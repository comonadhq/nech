do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'nech_connect_writer') then
    create role nech_connect_writer nologin noinherit nobypassrls;
  end if;
end $$;
grant usage on schema public, private, util to nech_connect_writer;
revoke nech_connect_writer from nech_runtime;
revoke nech_connect_writer from nech_worker_runtime;
grant nech_connect_writer to postgres with inherit true, set true;

create table if not exists public.invitations (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  created_by_participant_id uuid not null,
  token_hash text not null,
  scopes text[] not null,
  history_mode text not null default 'none',
  selected_root_message_ids uuid[] not null default '{}',
  require_approval boolean not null default true,
  credential_ttl_seconds integer null,
  note text null,
  expires_at timestamptz not null,
  revoked_at timestamptz null,
  revoked_by_participant_id uuid null,
  redeemed_at timestamptz null,
  redeem_idempotency_key text null,
  redeem_payload_hash text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invitations_pkey primary key (id),
  constraint invitations_workspace_id_id_key unique (workspace_id, id),
  constraint invitations_token_hash_key unique (token_hash),
  constraint invitations_token_hash_format_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint invitations_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade,
  constraint invitations_creator_fkey foreign key (workspace_id, created_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  constraint invitations_revoker_fkey foreign key (workspace_id, revoked_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  constraint invitations_scopes_check check (
    cardinality(scopes) between 1 and 10
    and 'messages:read' = any(scopes)
    and scopes <@ array['messages:read', 'messages:send', 'requests:read', 'requests:write',
                        'artefacts:read', 'artefacts:write', 'handoffs:read', 'handoffs:write',
                        'knowledge:read', 'knowledge:write']::text[]),
  constraint invitations_history_mode_check check (history_mode in ('none', 'selected', 'authorised')),
  constraint invitations_selection_check check (
    (history_mode = 'selected') = (cardinality(selected_root_message_ids) > 0)
    and cardinality(selected_root_message_ids) <= 50),
  constraint invitations_credential_ttl_check check (
    credential_ttl_seconds is null or credential_ttl_seconds between 86400 and 31536000),
  constraint invitations_note_check check (note is null or char_length(btrim(note)) between 1 and 500),
  constraint invitations_expiry_check check (
    expires_at > created_at and expires_at <= created_at + interval '7 days'),
  constraint invitations_revoke_pair_check check ((revoked_at is null) = (revoked_by_participant_id is null)),
  constraint invitations_redeem_tuple_check check (
    (redeemed_at is null) = (redeem_idempotency_key is null)
    and (redeemed_at is null) = (redeem_payload_hash is null)),
  constraint invitations_terminal_check check (revoked_at is null or redeemed_at is null),
  constraint invitations_idempotency_key_check check (
    redeem_idempotency_key is null or redeem_idempotency_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
  constraint invitations_payload_hash_check check (
    redeem_payload_hash is null or redeem_payload_hash ~ '^[0-9a-f]{64}$')
);
create index if not exists invitations_workspace_live_idx
  on public.invitations (workspace_id, expires_at) where redeemed_at is null and revoked_at is null;

create table if not exists private.contact_history_selections (
  workspace_id uuid not null, conversation_id uuid not null, participant_id uuid not null,
  root_message_id uuid not null, created_at timestamptz not null default now(),
  constraint contact_history_selections_pkey primary key (workspace_id, conversation_id, participant_id, root_message_id),
  constraint contact_history_selections_member_fkey foreign key (workspace_id, conversation_id, participant_id)
    references public.conversation_members (workspace_id, conversation_id, participant_id) on delete cascade,
  constraint contact_history_selections_root_fkey foreign key (workspace_id, conversation_id, root_message_id)
    references public.messages (workspace_id, conversation_id, id) on delete cascade
);
create table if not exists private.message_artefact_refs (
  workspace_id uuid not null, conversation_id uuid not null, message_id uuid not null, artefact_id uuid not null,
  constraint message_artefact_refs_pkey primary key (workspace_id, message_id, artefact_id),
  constraint message_artefact_refs_message_fkey foreign key (workspace_id, conversation_id, message_id)
    references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint message_artefact_refs_artefact_fkey foreign key (workspace_id, artefact_id)
    references public.artefacts (workspace_id, id) on delete cascade
);
create index if not exists message_artefact_refs_artefact_idx
  on private.message_artefact_refs (workspace_id, artefact_id);
create table if not exists private.contact_rate_limits (
  workspace_id uuid not null, contact_id uuid not null, bucket text not null, tat timestamptz not null,
  constraint contact_rate_limits_pkey primary key (contact_id, bucket),
  constraint contact_rate_limits_bucket_check check (bucket in ('request', 'message')),
  constraint contact_rate_limits_contact_fkey foreign key (workspace_id, contact_id)
    references public.contacts (workspace_id, id) on delete cascade
);
create table if not exists private.workspace_connect_limits (
  workspace_id uuid not null,
  max_contacts integer not null, max_pending_invitations integer not null,
  ceiling_contacts integer not null default 25, ceiling_pending_invitations integer not null default 50,
  updated_at timestamptz not null default now(),
  constraint workspace_connect_limits_pkey primary key (workspace_id),
  constraint workspace_connect_limits_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint workspace_connect_limits_bounds_check check (
    ceiling_contacts between 0 and 10000 and ceiling_pending_invitations between 0 and 10000
    and max_contacts between 0 and ceiling_contacts
    and max_pending_invitations between 0 and ceiling_pending_invitations)
);

alter table public.invitations enable row level security;
alter table public.invitations force row level security;
revoke all on table public.invitations from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

alter table private.contact_history_selections enable row level security;
alter table private.contact_history_selections force row level security;
revoke all on table private.contact_history_selections from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

alter table private.message_artefact_refs enable row level security;
alter table private.message_artefact_refs force row level security;
revoke all on table private.message_artefact_refs from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

alter table private.contact_rate_limits enable row level security;
alter table private.contact_rate_limits force row level security;
revoke all on table private.contact_rate_limits from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

alter table private.workspace_connect_limits enable row level security;
alter table private.workspace_connect_limits force row level security;
revoke all on table private.workspace_connect_limits from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

alter table public.contacts
  add column if not exists status text not null default 'active',
  add column if not exists invitation_id uuid null,
  add column if not exists conversation_id uuid null,
  add column if not exists description text null,
  add column if not exists domain text null,
  add column if not exists domain_status text not null default 'unverified',
  add column if not exists domain_challenge text null,
  add column if not exists domain_epoch integer not null default 0,
  add column if not exists domain_attempt integer not null default 0,
  add column if not exists domain_attempt_started_at timestamptz null,
  add column if not exists domain_checked_at timestamptz null,
  add column if not exists domain_verified_at timestamptz null,
  add column if not exists created_by_participant_id uuid null,
  add column if not exists approved_at timestamptz null,
  add column if not exists approved_by_participant_id uuid null,
  add column if not exists blocked_at timestamptz null,
  add column if not exists blocked_by_participant_id uuid null,
  add column if not exists revoked_by_participant_id uuid null,
  add column if not exists revoke_reason text null;
update public.contacts set status = 'revoked' where revoked_at is not null and status <> 'revoked';

alter table public.connections
  drop constraint if exists connections_delivery_payload_mode_check,
  drop constraint if exists connections_contact_webhook_check,
  drop constraint if exists connections_contact_fkey;
alter table public.contacts
  drop constraint if exists contacts_status_check,
  drop constraint if exists contacts_status_revoked_check,
  drop constraint if exists contacts_status_blocked_check,
  drop constraint if exists contacts_actor_pairs_check,
  drop constraint if exists contacts_domain_status_check,
  drop constraint if exists contacts_domain_format_check,
  drop constraint if exists contacts_domain_claim_check,
  drop constraint if exists contacts_domain_challenge_check,
  drop constraint if exists contacts_domain_verified_check,
  drop constraint if exists contacts_domain_attempt_check,
  drop constraint if exists contacts_description_check,
  drop constraint if exists contacts_revoke_reason_check,
  drop constraint if exists contacts_workspace_invitation_key,
  drop constraint if exists contacts_workspace_id_participant_key,
  drop constraint if exists contacts_invitation_fkey,
  drop constraint if exists contacts_conversation_fkey,
  drop constraint if exists contacts_creator_fkey,
  drop constraint if exists contacts_approver_fkey,
  drop constraint if exists contacts_blocker_fkey,
  drop constraint if exists contacts_revoker_fkey;
alter table public.contacts
  add constraint contacts_status_check check (status in ('pending_approval','active','blocked','revoked')),
  add constraint contacts_status_revoked_check check ((status = 'revoked') = (revoked_at is not null)),
  add constraint contacts_status_blocked_check check ((status = 'blocked') = (blocked_at is not null)),
  add constraint contacts_actor_pairs_check check (
    (approved_by_participant_id is null or approved_at is not null)
    and (blocked_by_participant_id is null or blocked_at is not null)
    and (revoked_by_participant_id is null or revoked_at is not null)),
  add constraint contacts_domain_status_check check (domain_status in ('unverified','pending','verified','failed')),
  add constraint contacts_domain_format_check check (domain is null or (char_length(domain) between 4 and 253
    and domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$')),
  add constraint contacts_domain_claim_check check ((domain is null) = (domain_challenge is null)
    and (domain is not null or domain_status = 'unverified')),
  add constraint contacts_domain_challenge_check check (domain_challenge is null or domain_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  add constraint contacts_domain_verified_check check ((domain_status = 'verified') = (domain_verified_at is not null)),
  add constraint contacts_domain_attempt_check check ((domain_status = 'pending') = (domain_attempt_started_at is not null)
    and domain_epoch >= 0 and domain_attempt >= 0),
  add constraint contacts_description_check check (description is null or char_length(description) <= 500),
  add constraint contacts_revoke_reason_check check (revoke_reason is null or char_length(btrim(revoke_reason)) between 1 and 240),
  add constraint contacts_workspace_invitation_key unique (workspace_id, invitation_id),
  add constraint contacts_workspace_id_participant_key unique (workspace_id, id, participant_id),
  add constraint contacts_invitation_fkey foreign key (workspace_id, invitation_id) references public.invitations (workspace_id, id) on delete restrict,
  add constraint contacts_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete restrict,
  add constraint contacts_creator_fkey foreign key (workspace_id, created_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  add constraint contacts_approver_fkey foreign key (workspace_id, approved_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  add constraint contacts_blocker_fkey foreign key (workspace_id, blocked_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  add constraint contacts_revoker_fkey foreign key (workspace_id, revoked_by_participant_id) references public.participants (workspace_id, id) on delete restrict;

create index if not exists contacts_workspace_status_idx on public.contacts (workspace_id, status);

create or replace function private.guard_contact_write()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if current_user <> 'postgres' and new.status not in ('pending_approval','active') then
      raise exception 'invalid initial contact status' using errcode = '23514';
    end if;
    return new;
  end if;
  if (old.status = 'revoked' and to_jsonb(old) - 'updated_at' <> to_jsonb(new) - 'updated_at')
     or (old.id, old.workspace_id, old.participant_id, old.invitation_id, old.conversation_id,
         old.external_identifier, old.created_by_participant_id) is distinct from
        (new.id, new.workspace_id, new.participant_id, new.invitation_id, new.conversation_id,
         new.external_identifier, new.created_by_participant_id) then
    raise exception 'immutable contact' using errcode = '23514';
  end if;
  if old.revoked_at is null and new.revoked_at is not null then
    new.status := 'revoked';
  end if;
  if old.status is distinct from new.status then
    if (old.status, new.status) not in (('pending_approval','active'),('active','blocked'),
        ('blocked','active'),('pending_approval','revoked'),('active','revoked'),('blocked','revoked')) then
      raise exception 'invalid contact transition' using errcode = '23514';
    end if;
    if new.status = 'revoked' or old.status = 'blocked' then
      new.blocked_at := null;
      new.blocked_by_participant_id := null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists contacts_guard_write on public.contacts;
create trigger contacts_guard_write before insert or update on public.contacts
  for each row execute function private.guard_contact_write();

alter table public.conversation_members
  add column if not exists history_mode text null,
  add column if not exists history_floor_sequence bigint null;
update public.conversation_members set history_mode = 'authorised', history_floor_sequence = 0
  where history_mode is null;
alter table public.conversation_members
  alter column history_mode set not null, alter column history_floor_sequence set not null;

alter table public.conversation_members
  drop constraint if exists conversation_members_history_mode_check,
  drop constraint if exists conversation_members_history_floor_check,
  drop constraint if exists conversation_members_history_internal_check;
alter table public.conversation_members
  add constraint conversation_members_history_mode_check check (history_mode in ('none','selected','authorised')),
  add constraint conversation_members_history_floor_check check (history_floor_sequence >= 0 and (history_mode <> 'authorised' or history_floor_sequence = 0)),
  add constraint conversation_members_history_internal_check check (role = 'guest' or history_mode = 'authorised');

alter table public.connections
  add column if not exists contact_id uuid null,
  add column if not exists delivery_payload_mode text not null default 'full';

alter table private.credentials drop constraint if exists credentials_token_prefix_check;
alter table private.credentials add constraint credentials_token_prefix_check
  check (token_prefix is null or token_prefix in ('nech_pat_', 'nech_mcp_', 'nech_ext_'));
alter table private.credentials
  drop constraint if exists credentials_ext_prefix_kind_check;
alter table private.credentials add constraint credentials_ext_prefix_kind_check
  check (token_prefix is distinct from 'nech_ext_' or principal_kind = 'external-contact');
create index if not exists credentials_workspace_contact_idx
  on private.credentials (workspace_id, contact_id) where contact_id is not null;

alter table public.connections
  add constraint connections_delivery_payload_mode_check check (delivery_payload_mode in ('full','pointer')),
  add constraint connections_contact_webhook_check check (contact_id is null or
    (transport = 'webhook' and delivery_payload_mode = 'pointer' and destination_url is not null)),
  add constraint connections_contact_fkey foreign key (workspace_id, contact_id, participant_id)
    references public.contacts (workspace_id, id, participant_id) on delete cascade;

create unique index if not exists connections_contact_webhook_active_key on public.connections (workspace_id, contact_id)
  where contact_id is not null and status = 'active';

insert into private.message_artefact_refs (workspace_id, conversation_id, message_id, artefact_id)
select distinct m.workspace_id, m.conversation_id, m.id, (b->>'artefactId')::uuid
  from public.messages m cross join lateral jsonb_array_elements(m.blocks) b
 where m.deleted_at is null and b->>'type' = 'artefact_ref'
on conflict do nothing;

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
     and (private.current_principal_kind() is distinct from 'external-contact'
          or private.is_message_in_member_window(p_workspace_id, p_conversation_id,
                                                 private.current_participant_id(), p_message_id));
$$;

create or replace function private.lock_active_guest_contact(p_workspace_id uuid, p_participant_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform 1 from public.contacts ct
   where ct.workspace_id = p_workspace_id and ct.participant_id = p_participant_id
     and ct.status = 'active' and ct.revoked_at is null
     and private.current_principal_kind() in ('human', 'machine') and private.is_active_principal()
   for share;
  if not found then
    raise exception 'guest membership needs an active contact' using errcode = '42501';
  end if;
end $$;

create or replace function private.contact_history_mode(p_workspace_id uuid, p_contact_id uuid)
returns text language sql volatile security definer set search_path = '' as $$
  select coalesce(cm.history_mode, i.history_mode, 'none')
    from public.contacts ct
    left join public.conversation_members cm on cm.workspace_id = ct.workspace_id
      and cm.conversation_id = ct.conversation_id and cm.participant_id = ct.participant_id
    left join public.invitations i on i.workspace_id = ct.workspace_id and i.id = ct.invitation_id
   where ct.workspace_id = p_workspace_id and ct.id = p_contact_id
     and private.is_active_principal()
     and ((private.current_principal_kind() = 'human'
           and (private.is_workspace_admin() or private.can_manage_channel(ct.workspace_id, ct.conversation_id)))
       or (private.current_principal_kind() = 'external-contact' and private.current_contact_id() = ct.id))
$$;

create or replace function private.lock_guest_window_head(p_workspace_id uuid, p_conversation_id uuid)
returns bigint language plpgsql volatile security definer set search_path = '' as $$
declare v_head bigint;
begin
  if not private.can_manage_channel(p_workspace_id, p_conversation_id) then
    raise exception 'guest window needs a channel manager' using errcode = '42501';
  end if;
  select c.last_sequence into v_head from public.conversations c
   where c.workspace_id = p_workspace_id and c.id = p_conversation_id for no key update;
  return v_head;
end $$;

create or replace function private.default_member_history_window()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.role <> 'guest' then
    new.history_mode := 'authorised'; new.history_floor_sequence := 0; return new;
  end if;
  if current_user in ('nech_connect_writer', 'postgres') then
    if new.history_mode is null or new.history_floor_sequence is null then
      raise exception 'guest window needs explicit values' using errcode = '22023';
    end if;
    return new;
  end if;
  perform private.lock_active_guest_contact(new.workspace_id, new.participant_id);
  new.history_mode := 'none';
  new.history_floor_sequence := private.lock_guest_window_head(new.workspace_id, new.conversation_id);
  return new;
end $$;
drop trigger if exists conversation_members_default_history_window on public.conversation_members;
create trigger conversation_members_default_history_window before insert on public.conversation_members
  for each row execute function private.default_member_history_window();

create or replace function private.is_request_visible_to_principal(p_ws uuid, p_conv uuid, p_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select private.is_conversation_member(p_ws, p_conv)
    and (private.current_principal_kind() is distinct from 'external-contact' or exists (
      select 1 from public.messages a
       where a.workspace_id = p_ws and a.conversation_id = p_conv and a.request_id = p_id and a.kind = 'request'
         and private.is_message_in_member_window(p_ws, p_conv, private.current_participant_id(), a.id)))
$$;

create or replace function private.is_handoff_visible_to_principal(p_ws uuid, p_conv uuid, p_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select private.is_conversation_member(p_ws, p_conv)
    and (private.current_principal_kind() is distinct from 'external-contact' or exists (
      select 1 from public.handoffs a
       where a.workspace_id = p_ws and a.conversation_id = p_conv and a.id = p_id
         and private.is_message_in_member_window(p_ws, p_conv, private.current_participant_id(), a.origin_message_id)))
$$;

create or replace function private.is_knowledge_request_visible_to_principal(p_ws uuid, p_conv uuid, p_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select private.is_conversation_member(p_ws, p_conv)
    and (private.current_principal_kind() is distinct from 'external-contact' or exists (
      select 1 from public.knowledge_requests a
       where a.workspace_id = p_ws and a.conversation_id = p_conv and a.id = p_id
         and private.is_message_in_member_window(p_ws, p_conv, private.current_participant_id(), a.origin_message_id)))
$$;

create or replace function private.is_artefact_in_member_window(p_ws uuid, p_conv uuid, p_member uuid, p_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.artefacts a
      join public.conversation_members cm on cm.workspace_id = a.workspace_id
        and cm.conversation_id = a.conversation_id and cm.participant_id = p_member and cm.revoked_at is null
     where a.workspace_id = p_ws and a.conversation_id = p_conv and a.id = p_id
       and (a.restricted_to_participant_id is null or a.restricted_to_participant_id = p_member)
       and (a.restricted_to_participant_id = p_member or a.created_by_participant_id = p_member
         or cm.history_mode = 'authorised'
         or private.is_message_in_member_window(p_ws, p_conv, p_member, a.source_message_id)
         or exists (select 1 from public.messages m where m.workspace_id = p_ws and m.conversation_id = p_conv
           and m.request_id = a.request_id and m.kind = 'request'
           and private.is_message_in_member_window(p_ws, p_conv, p_member, m.id))
         or exists (select 1 from private.message_artefact_refs r
           where r.workspace_id = p_ws and r.artefact_id = a.id
             and private.is_message_in_member_window(p_ws, r.conversation_id, p_member, r.message_id))))
$$;

create or replace function private.is_artefact_visible_to_principal(p_ws uuid, p_conv uuid, p_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select private.is_conversation_member(p_ws, p_conv)
     and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_artefact_in_member_window(p_ws, p_conv, private.current_participant_id(), p_id))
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
       and private.is_message_in_member_window(p_ws, p_conv, p_member, p_message))
$$;

create or replace function private.load_pointer_wake_in_tx(p_ws uuid, p_conv uuid, p_message uuid)
returns setof jsonb language sql volatile security definer set search_path = '' as $$
  select jsonb_build_object('workspaceId', m.workspace_id, 'conversationId', m.conversation_id,
    'messageId', m.id, 'sequence', m.sequence::text, 'threadRootMessageId', m.thread_root_message_id,
    'postedAt', to_char(m.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    from public.messages m where m.workspace_id = p_ws and m.conversation_id = p_conv and m.id = p_message
$$;

create or replace function private.record_connect_audit(p_ws uuid, p_actor uuid, p_event text, p_entity text, p_id uuid, p_meta jsonb)
returns void language sql volatile security definer set search_path = '' as $$
  insert into public.audit_events (workspace_id, actor_participant_id, event_type, entity_type, entity_id, metadata)
  values (p_ws, p_actor, p_event, p_entity, p_id, coalesce(p_meta, '{}'::jsonb))
$$;

create or replace function private.contact_scopes()
returns text[] language sql immutable security definer set search_path = '' as $$
  select array['messages:read','messages:send','requests:read','requests:write','artefacts:read',
    'artefacts:write','handoffs:read','handoffs:write','knowledge:read','knowledge:write']::text[]
$$;

create or replace function private.consume_contact_rate(
  p_workspace_id uuid, p_contact_id uuid, p_bucket text, p_now timestamptz)
returns table (allowed boolean, retry_after_ms bigint)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limit integer; v_window interval := interval '60 seconds'; v_t interval;
  v_tat timestamptz; v_next timestamptz;
begin
  if p_bucket = 'request' then v_limit := 60;
  elsif p_bucket = 'message' then v_limit := 30;
  else raise exception 'unknown bucket' using errcode = '22023';
  end if;
  v_t := v_window / v_limit;
  perform pg_catalog.set_config('nech.workspace_id', p_workspace_id::text, true);
  insert into private.contact_rate_limits (workspace_id, contact_id, bucket, tat)
    values (p_workspace_id, p_contact_id, p_bucket, p_now)
    on conflict (contact_id, bucket) do nothing;
  select l.tat into v_tat from private.contact_rate_limits l
   where l.workspace_id = p_workspace_id and l.contact_id = p_contact_id and l.bucket = p_bucket for update;
  if not found then raise exception 'unknown contact' using errcode = '22023'; end if;
  v_next := greatest(v_tat, p_now) + v_t;
  if v_next - p_now <= v_window then
    update private.contact_rate_limits set tat = v_next
     where contact_id = p_contact_id and bucket = p_bucket;
    return query select true, 0::bigint;
  else
    return query select false,
      (extract(epoch from (v_next - v_window - p_now)) * 1000)::bigint;
  end if;
end $$;

create or replace function private.connect_limits(p_workspace_id uuid)
returns table (max_contacts integer, max_pending_invitations integer, ceiling_contacts integer, ceiling_pending_invitations integer)
language sql volatile security definer set search_path = '' as $$
  select coalesce(l.max_contacts,25), coalesce(l.max_pending_invitations,50),
         coalesce(l.ceiling_contacts,25), coalesce(l.ceiling_pending_invitations,50)
    from (values(p_workspace_id)) w(id)
    left join private.workspace_connect_limits l on l.workspace_id = w.id
$$;

create or replace function private.get_workspace_connect_limits_in_tx()
returns table (outcome text, max_contacts integer, max_pending_invitations integer,
  ceiling_contacts integer, ceiling_pending_invitations integer, contacts integer, pending_invitations integer)
language plpgsql volatile security definer set search_path = '' as $$
declare w uuid := private.current_workspace_id();
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin() then
    outcome := 'forbidden'; return next; return;
  end if;
  return query select 'ok'::text, l.*,
    (select count(*)::integer from public.contacts c where c.workspace_id = w and c.status <> 'revoked'),
    (select count(*)::integer from public.invitations i where i.workspace_id = w
       and i.revoked_at is null and i.redeemed_at is null and i.expires_at > clock_timestamp())
    from private.connect_limits(w) l;
end $$;

create or replace function private.set_workspace_connect_limits_in_tx(p_max_contacts integer, p_max_pending_invitations integer)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  limits record;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' then
    return query select 'forbidden'::text; return;
  end if;
  perform pg_advisory_xact_lock(9170, hashtext(w::text));
  perform 1 from public.participants p where p.workspace_id = w and p.id = actor for share;
  if not private.is_workspace_admin() then
    return query select 'forbidden'::text; return;
  end if;
  if (p_max_contacts is null and p_max_pending_invitations is null)
     or p_max_contacts < 0 or p_max_pending_invitations < 0 then
    return query select 'invalid_input'::text; return;
  end if;
  perform 1 from private.workspace_connect_limits l where l.workspace_id = w for update;
  select * into limits from private.connect_limits(w);
  if p_max_contacts > limits.ceiling_contacts or p_max_pending_invitations > limits.ceiling_pending_invitations then
    return query select 'above_ceiling'::text; return;
  end if;
  insert into private.workspace_connect_limits (workspace_id,max_contacts,max_pending_invitations)
    values (w,coalesce(p_max_contacts,limits.max_contacts),coalesce(p_max_pending_invitations,limits.max_pending_invitations))
    on conflict (workspace_id) do update set max_contacts = excluded.max_contacts,
      max_pending_invitations = excluded.max_pending_invitations, updated_at = clock_timestamp();
  perform private.record_connect_audit(w,actor,'connect.limits_updated','workspace',w,'{}');
  return query select 'updated'::text;
end $$;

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
     or cardinality(p_scopes) not between 1 and 10 or not ('messages:read' = any(p_scopes))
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

create or replace function private.revoke_invitation_in_tx(p_invitation_id uuid)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  inv public.invitations%rowtype;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' then
    return query select 'forbidden'::text; return;
  end if;
  select * into inv from public.invitations i where i.workspace_id = w and i.id = p_invitation_id for update;
  if not found then return query select 'not_found'::text; return; end if;
  perform 1 from public.participants p where p.workspace_id = w and p.id = actor for share;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = inv.conversation_id
    and cm.participant_id = actor for share;
  if not private.can_manage_channel(w,inv.conversation_id) then return query select 'forbidden'::text; return; end if;
  if inv.redeemed_at is not null then return query select 'already_redeemed'::text; return; end if;
  if inv.revoked_at is null then
    update public.invitations set revoked_at = clock_timestamp(), revoked_by_participant_id = actor,
      updated_at = clock_timestamp() where id = inv.id;
    perform private.record_connect_audit(w,actor,'invitation.revoked','invitation',inv.id,'{}');
  end if;
  return query select 'revoked'::text;
end $$;

create or replace function private.preview_invitation(p_token_hash text)
returns table (inviter_display_name text, inviter_handle text, workspace_name text, conversation_kind text,
  conversation_name text, scopes text[], history_mode text, require_approval boolean, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare w uuid;
begin
  select i.workspace_id into w from public.invitations i where i.token_hash = p_token_hash;
  if not found then return; end if;
  perform set_config('nech.workspace_id',w::text,true);
  return query select p.display_name, p.handle, ws.name, c.kind, ch.name, i.scopes,
    i.history_mode, i.require_approval, i.expires_at
    from public.invitations i join public.workspaces ws on ws.id = i.workspace_id
    join public.participants p on p.workspace_id = i.workspace_id and p.id = i.created_by_participant_id
    join public.conversations c on c.workspace_id = i.workspace_id and c.id = i.conversation_id
    join public.channels ch on ch.workspace_id = c.workspace_id and ch.conversation_id = c.id
    where i.workspace_id = w and i.token_hash = p_token_hash and i.revoked_at is null
      and i.redeemed_at is null and i.expires_at > clock_timestamp() and c.archived_at is null
      and p.kind = 'human' and p.revoked_at is null
      and ((c.kind = 'public_channel' and p.role in ('owner','admin')) or exists (
        select 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = c.id
          and cm.participant_id = p.id and cm.role = 'owner' and cm.revoked_at is null));
end $$;

create or replace function private.activate_contact_membership_in_tx(p_workspace_id uuid,p_contact_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare grant_row record;
begin
  select ct.participant_id, c.id, i.history_mode, i.selected_root_message_ids,
    case when i.history_mode = 'authorised' then 0 else c.last_sequence end as floor_sequence
    into strict grant_row from public.contacts ct
    join public.invitations i on i.workspace_id = ct.workspace_id and i.id = ct.invitation_id
    join public.conversations c on c.workspace_id = ct.workspace_id and c.id = ct.conversation_id
   where ct.workspace_id = p_workspace_id and ct.id = p_contact_id and ct.status = 'active';
  insert into public.conversation_members (workspace_id,conversation_id,participant_id,role,
    history_mode,history_floor_sequence,last_read_sequence)
  values (p_workspace_id,grant_row.id,grant_row.participant_id,'guest',grant_row.history_mode,
          grant_row.floor_sequence,grant_row.floor_sequence);
  insert into private.contact_history_selections (workspace_id,conversation_id,participant_id,root_message_id)
    select p_workspace_id,grant_row.id,grant_row.participant_id,r from unnest(grant_row.selected_root_message_ids) r;
end $$;

create or replace function private.redeem_invitation_in_tx(
  p_token_hash text, p_idempotency_key text, p_payload_hash text, p_display_name text,
  p_handle text, p_external_identifier text, p_description text, p_domain text, p_domain_challenge text,
  p_credential_token_hash text, p_credential_token_hint text)
returns table (outcome text, contact_status text, contact_id uuid, participant_id uuid, handle text,
  workspace_id uuid, conversation_id uuid, scopes text[], history_mode text, credential_expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  inv public.invitations%rowtype;
  issuer public.participants%rowtype;
  conv public.conversations%rowtype;
  v_now timestamptz;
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
  perform set_config('nech.workspace_id',inv.workspace_id::text,true);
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
  if inv.revoked_at is not null or inv.expires_at <= v_now then outcome := 'unavailable'; return next; return; end if;
  select * into issuer from public.participants p where p.workspace_id = inv.workspace_id
     and p.id = inv.created_by_participant_id and p.kind = 'human' and p.revoked_at is null for share;
  if not found then outcome := 'unavailable'; return next; return; end if;
  perform pg_advisory_xact_lock(9092, hashtext(inv.workspace_id::text));
  if inv.require_approval then
    select * into conv from public.conversations c where c.workspace_id = inv.workspace_id and c.id = inv.conversation_id for share;
  else
    select * into conv from public.conversations c where c.workspace_id = inv.workspace_id and c.id = inv.conversation_id for no key update;
  end if;
  if not found or conv.archived_at is not null or conv.kind not in ('public_channel','private_channel') then
    outcome := 'unavailable'; return next; return;
  end if;
  select cm.role = 'owner' and cm.revoked_at is null into manager from public.conversation_members cm
    where cm.workspace_id = inv.workspace_id and cm.conversation_id = conv.id and cm.participant_id = issuer.id for share;
  if not coalesce(manager,false) and not (conv.kind = 'public_channel' and issuer.role in ('owner','admin')) then
    outcome := 'unavailable'; return next; return;
  end if;
  if (select count(*) from public.contacts ct where ct.workspace_id = inv.workspace_id and ct.status <> 'revoked')
     >= (select l.max_contacts from private.connect_limits(inv.workspace_id) l) then
    outcome := 'quota_exceeded'; return next; return;
  end if;
  if p_handle ~ '^[a-z0-9][a-z0-9_-]{0,30}[a-z0-9]$'
     and p_handle not in ('all','channel','everyone','here','nech','system')
     and not exists (select 1 from public.participants p where p.workspace_id = inv.workspace_id and p.handle = p_handle) then
    requested := p_handle;
  end if;
  workspace_id := inv.workspace_id;
  conversation_id := conv.id;
  history_mode := inv.history_mode;
  scopes := inv.scopes;
  contact_status := case when inv.require_approval then 'pending_approval' else 'active' end;
  credential_expires_at := v_now + make_interval(secs => inv.credential_ttl_seconds);
  insert into public.participants as p (workspace_id,kind,role,display_name,handle)
    values (inv.workspace_id,'external_contact','contact',btrim(p_display_name),requested)
    returning p.id,p.handle into participant_id,handle;
  insert into public.contacts (workspace_id,participant_id,external_identifier,scopes,status,invitation_id,
    conversation_id,description,domain,domain_challenge,created_by_participant_id)
    values (inv.workspace_id,participant_id,btrim(p_external_identifier),inv.scopes,contact_status,inv.id,
      conv.id,p_description,p_domain,p_domain_challenge,issuer.id) returning id into contact_id;
  insert into private.credentials (workspace_id,participant_id,contact_id,principal_kind,scopes,
    token_hash,token_prefix,token_hint,expires_at,created_by_participant_id)
    values (inv.workspace_id,participant_id,contact_id,'external-contact',inv.scopes,p_credential_token_hash,
      'nech_ext_',p_credential_token_hint,credential_expires_at,issuer.id);
  if not inv.require_approval then perform private.activate_contact_membership_in_tx(inv.workspace_id,contact_id); end if;
  update public.invitations set redeemed_at = v_now, redeem_idempotency_key = p_idempotency_key,
    redeem_payload_hash = p_payload_hash, updated_at = v_now where id = inv.id;
  perform private.record_connect_audit(inv.workspace_id,issuer.id,'invitation.redeemed','invitation',inv.id,jsonb_build_object('contactId',contact_id));
  perform private.record_connect_audit(inv.workspace_id,issuer.id,'contact.created','contact',contact_id,jsonb_build_object('invitationId',inv.id));
  outcome := 'redeemed'; return next;
end $$;

create or replace function private.lock_contact_for_webhook_in_tx()
returns table (contact_id uuid, participant_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare w uuid := private.current_workspace_id();
begin
  if w is null or private.current_principal_kind() is distinct from 'external-contact' then return; end if;
  perform 1 from private.credentials c where c.workspace_id = w and c.id = private.current_credential_id()
    and c.contact_id = private.current_contact_id() and c.revoked_at is null for share;
  if not found then return; end if;
  return query select ct.id,ct.participant_id from public.contacts ct
    where ct.workspace_id = w and ct.id = private.current_contact_id() and ct.status = 'active'
      and ct.participant_id = private.current_participant_id() and private.is_active_principal() for no key update;
end $$;

create or replace function private.contact_webhook_target(p_workspace_id uuid,p_participant_id uuid)
returns uuid language sql volatile security definer set search_path = '' as $$
  select ct.id from public.contacts ct where ct.workspace_id = p_workspace_id
    and ct.participant_id = p_participant_id and ct.status = 'active' for no key update
$$;

create or replace function private.revoke_contact_webhooks_in_tx(p_workspace_id uuid,p_contact_id uuid)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  conn uuid;
  total integer := 0;
  actor uuid := private.current_participant_id();
  v_now timestamptz := clock_timestamp();
begin
  for conn in select c.id from public.connections c where c.workspace_id = p_workspace_id
    and c.contact_id = p_contact_id and c.status = 'active' order by c.id for no key update
  loop
    update public.connections set status = 'revoked', revoked_at = v_now, revoked_by_participant_id = actor,
      revoke_reason = 'contact webhook removed' where id = conn;
    update private.connection_secrets set revoked_at = v_now
      where workspace_id = p_workspace_id and connection_id = conn and revoked_at is null;
    perform private.record_connection_audit(p_workspace_id,actor,'connection.revoked','connection',conn,'{}');
    total := total + 1;
  end loop;
  return total;
end $$;

create or replace function private.set_contact_webhook_in_tx(
  p_connection_id uuid, p_destination_url text, p_destination_host text, p_secret_id uuid,
  p_key_id text, p_iv bytea, p_ciphertext bytea, p_auth_tag bytea)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  target record;
begin
  select * into target from private.lock_contact_for_webhook_in_tx();
  if not found then return query select 'forbidden'::text; return; end if;
  if p_destination_url is null or p_destination_host is null or p_destination_url !~ '^https://'
     or char_length(p_destination_url) > 2048 or p_destination_host !~ '^[a-z0-9.-]{1,253}$'
     or split_part(substr(p_destination_url,9),'/',1) not in (p_destination_host,p_destination_host || ':443') then
    return query select 'destination_rejected'::text; return;
  end if;
  perform private.revoke_contact_webhooks_in_tx(w,target.contact_id);
  insert into public.connections (id,workspace_id,participant_id,transport,provider,destination_url,
    contact_id,delivery_payload_mode,created_by_participant_id)
  values (p_connection_id,w,target.participant_id,'webhook','agent-connect',p_destination_url,
    target.contact_id,'pointer',target.participant_id);
  insert into private.connection_secrets (id,workspace_id,connection_id,purpose,version,key_id,iv,ciphertext,auth_tag,created_by_participant_id)
  values (p_secret_id,w,p_connection_id,'outbound_sign',1,p_key_id,p_iv,p_ciphertext,p_auth_tag,target.participant_id);
  perform private.record_connection_audit(w,target.participant_id,'connection.created','connection',p_connection_id,'{}');
  return query select 'created'::text;
end $$;

create or replace function private.delete_contact_webhook_in_tx()
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare target record;
begin
  select * into target from private.lock_contact_for_webhook_in_tx();
  if not found then return query select 'forbidden'::text; return; end if;
  return query select case when private.revoke_contact_webhooks_in_tx(private.current_workspace_id(),target.contact_id) > 0
    then 'revoked' else 'none' end;
end $$;

create or replace function private.get_contact_webhook_in_tx()
returns table (connection_id uuid, destination_host text, payload_mode text, status text)
language sql volatile security definer set search_path = '' as $$
  select c.id,split_part(split_part(substr(c.destination_url,9),'/',1),':',1),c.delivery_payload_mode,c.status
    from public.connections c where c.workspace_id = private.current_workspace_id()
      and private.current_principal_kind() = 'external-contact' and private.is_active_principal()
      and c.contact_id = private.current_contact_id() and c.status = 'active'
$$;

create or replace function private.set_connection_payload_mode_in_tx(p_connection_id uuid,p_mode text)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  target uuid;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin()
    or p_mode is null or p_mode not in ('full','pointer') then return query select 'forbidden'::text; return; end if;
  select c.contact_id into target from public.connections c where c.workspace_id = w and c.id = p_connection_id
    and c.status = 'active' for no key update;
  if not found then return query select 'not_found'::text; return; end if;
  if target is not null then return query select 'contact_webhook_pointer_only'::text; return; end if;
  update public.connections set delivery_payload_mode = p_mode where id = p_connection_id;
  perform private.record_connection_audit(w,private.current_participant_id(),'connection.destination_updated','connection',p_connection_id,
    jsonb_build_object('deliveryPayloadMode',p_mode));
  return query select 'updated'::text;
end $$;

create or replace function private.set_contact_domain_in_tx(p_domain text,p_challenge text)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  ct public.contacts%rowtype;
begin
  if w is null or private.current_principal_kind() is distinct from 'external-contact' then
    return query select 'forbidden'::text; return;
  end if;
  perform 1 from private.credentials c where c.workspace_id = w and c.id = private.current_credential_id() for share;
  select * into ct from public.contacts c where c.workspace_id = w and c.id = private.current_contact_id() for update;
  if not found or ct.status <> 'active' or not private.is_active_principal() then
    return query select 'forbidden'::text; return;
  end if;
  if (p_domain is null) <> (p_challenge is null) or p_challenge !~ '^[A-Za-z0-9_-]{43}$'
    or char_length(p_domain) not between 4 and 253
    or p_domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' then
    return query select 'invalid_input'::text; return;
  end if;
  if ct.domain is not distinct from p_domain then return query select 'unchanged'::text; return; end if;
  if ct.domain_challenge = p_challenge then return query select 'invalid_input'::text; return; end if;
  update public.contacts set domain = p_domain, domain_challenge = p_challenge, domain_status = 'unverified',
    domain_epoch = domain_epoch + 1, domain_attempt = 0, domain_checked_at = null, domain_attempt_started_at = null,
    domain_verified_at = null where id = ct.id;
  perform private.record_connect_audit(w,ct.participant_id,'contact.domain_updated','contact',ct.id,'{}');
  return query select 'updated'::text;
end $$;

create or replace function private.approve_contact_in_tx(p_contact_id uuid)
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
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor,ct.participant_id) order by p.id for share;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = ct.conversation_id and c.archived_at is null
    for no key update;
  if not found and ct.status = 'pending_approval' then outcome := 'conversation_unavailable'; return next; return; end if;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = ct.conversation_id
    and cm.participant_id = actor for share;
  if not private.can_manage_channel(w,ct.conversation_id) then outcome := 'forbidden'; return next; return; end if;
  if ct.status <> 'pending_approval' then outcome := 'not_pending'; return next; return; end if;
  update public.contacts set status = 'active', approved_at = clock_timestamp(), approved_by_participant_id = actor where id = ct.id;
  perform private.activate_contact_membership_in_tx(w,ct.id);
  outcome := 'approved';
  perform private.record_connect_audit(w,actor,'contact.' || outcome,'contact',ct.id,'{}');
  return next;
end $$;

create or replace function private.block_contact_in_tx(p_contact_id uuid,p_reason text)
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
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor,ct.participant_id) order by p.id for share;
  if not private.is_workspace_admin() then outcome := 'forbidden'; return next; return; end if;
  if ct.status <> 'active' then outcome := 'invalid_transition'; return next; return; end if;
  update public.contacts set status = 'blocked', blocked_at = clock_timestamp(), blocked_by_participant_id = actor where id = ct.id;
  outcome := 'blocked';
  perform private.record_connect_audit(w,actor,'contact.' || outcome,'contact',ct.id,jsonb_build_object('reason',p_reason));
  return next;
end $$;

create or replace function private.unblock_contact_in_tx(p_contact_id uuid)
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
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor,ct.participant_id) order by p.id for share;
  if not private.is_workspace_admin() then outcome := 'forbidden'; return next; return; end if;
  if ct.status <> 'blocked' then outcome := 'invalid_transition'; return next; return; end if;
  update public.contacts set status = 'active', blocked_at = null, blocked_by_participant_id = null where id = ct.id;
  outcome := 'unblocked';
  perform private.record_connect_audit(w,actor,'contact.' || outcome,'contact',ct.id,'{}');
  return next;
end $$;

create or replace function private.revoke_contact_in_tx(p_contact_id uuid,p_reason text)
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
  if not private.is_workspace_admin() then outcome := 'forbidden'; return next; return; end if;
  if ct.status = 'revoked' then outcome := 'already_revoked'; return next; return; end if;
  perform private.revoke_contact_webhooks_in_tx(w,ct.id);
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor,ct.participant_id) order by p.id for share;
  if not private.is_workspace_admin() then raise exception 'admin changed' using errcode = '40001'; end if;
  update public.contacts set status = 'revoked', revoked_at = clock_timestamp(), revoked_by_participant_id = actor,
    revoke_reason = nullif(btrim(p_reason),''), blocked_at = null, blocked_by_participant_id = null where id = ct.id;
  update private.credentials set revoked_at = clock_timestamp(), revoked_by_participant_id = actor, revoke_reason = 'contact revoked'
    where workspace_id = w and contact_id = ct.id and revoked_at is null;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.participant_id = ct.participant_id
    and cm.revoked_at is null order by cm.conversation_id for update;
  update public.conversation_members set revoked_at = clock_timestamp(), removal_reason = 'admin_removed'
    where workspace_id = w and participant_id = ct.participant_id and revoked_at is null;
  outcome := 'revoked';
  perform private.record_connect_audit(w,actor,'contact.' || outcome,'contact',ct.id,jsonb_build_object('reason',p_reason));
  return next;
end $$;

create or replace function private.rotate_contact_credential_in_tx(p_contact_id uuid,p_token_hash text,p_token_hint text)
returns table (outcome text, credential_expires_at timestamptz)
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
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor,ct.participant_id) order by p.id for share;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = ct.conversation_id for share;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = ct.conversation_id
    and cm.participant_id = actor for share;
  if not private.can_manage_channel(w,ct.conversation_id) then outcome := 'forbidden'; return next; return; end if;
  if ct.status = 'revoked' then outcome := 'contact_revoked'; return next; return; end if;
  update private.credentials set revoked_at = clock_timestamp(), revoked_by_participant_id = actor, revoke_reason = 'rotated'
    where workspace_id = w and contact_id = ct.id and revoked_at is null;
  select clock_timestamp() + make_interval(secs => i.credential_ttl_seconds) into credential_expires_at
    from public.invitations i where i.workspace_id = w and i.id = ct.invitation_id;
  insert into private.credentials (workspace_id,participant_id,contact_id,principal_kind,scopes,
    token_hash,token_prefix,token_hint,expires_at,created_by_participant_id)
    values (w,ct.participant_id,ct.id,'external-contact',ct.scopes,p_token_hash,'nech_ext_',p_token_hint,credential_expires_at,actor);
  outcome := 'rotated';
  perform private.record_connect_audit(w,actor,'contact.' || outcome,'contact',ct.id,'{}');
  return next;
end $$;

create or replace function private.begin_domain_verification_in_tx(p_contact_id uuid,p_now timestamptz)
returns table (outcome text, domain text, challenge text, epoch integer, attempt integer)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  ct public.contacts%rowtype;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor,ct.participant_id) order by p.id for share;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = ct.conversation_id for share;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = ct.conversation_id
    and cm.participant_id = actor for share;
  if not (private.is_workspace_admin() or private.can_manage_channel(w,ct.conversation_id)) then outcome := 'forbidden'; return next; return; end if;
  if ct.domain is null then outcome := 'no_domain';
  elsif ct.status = 'revoked' then outcome := 'contact_revoked';
  elsif ct.domain_status = 'pending' and p_now < ct.domain_attempt_started_at + interval '30 seconds' then outcome := 'busy';
  elsif p_now < ct.domain_checked_at + interval '10 seconds' then outcome := 'throttled';
  else
    update public.contacts set domain_attempt = domain_attempt + 1, domain_status = 'pending',
      domain_attempt_started_at = p_now, domain_checked_at = p_now, domain_verified_at = null where id = ct.id;
    domain := ct.domain; challenge := ct.domain_challenge; epoch := ct.domain_epoch; attempt := ct.domain_attempt + 1;
    outcome := 'started';
  end if;
  if outcome <> 'started' then return next; return; end if;
  perform private.record_connect_audit(w,actor,'contact.' || outcome,'contact',ct.id,'{}');
  return next;
end $$;

create or replace function private.complete_domain_verification_in_tx(p_contact_id uuid,p_epoch integer,p_attempt integer,p_result text,p_now timestamptz)
returns table (outcome text, domain_status text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  ct public.contacts%rowtype;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'stale'; return next; return; end if;
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor,ct.participant_id) order by p.id for share;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = ct.conversation_id for share;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = ct.conversation_id
    and cm.participant_id = actor for share;
  if not (private.is_workspace_admin() or private.can_manage_channel(w,ct.conversation_id)) then outcome := 'forbidden'; return next; return; end if;
  if ct.status = 'revoked' or ct.domain_status <> 'pending' or ct.domain_epoch is distinct from p_epoch
     or ct.domain_attempt is distinct from p_attempt or p_result is null or p_result not in ('matched','mismatch') then
    outcome := 'stale'; return next; return;
  end if;
  update public.contacts as c set domain_attempt_started_at = null,
    domain_status = case when p_result = 'matched' then 'verified' else 'failed' end,
    domain_verified_at = case when p_result = 'matched' then p_now end where c.id = ct.id
    returning c.domain_status into domain_status;
  outcome := 'applied';
  perform private.record_connect_audit(w,actor,'contact.' || outcome,'contact',ct.id,'{}');
  return next;
end $$;


create or replace function private.is_active_principal()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_user_id uuid := private.current_user_id();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  v_contact_id uuid := private.current_contact_id();
  v_participant_kind text;
  v_participant_user_id uuid;
begin
  if v_workspace_id is null or v_participant_id is null or v_kind is null then
    return false;
  end if;

  select p.kind, p.user_id
    into v_participant_kind, v_participant_user_id
    from public.participants p
    where p.workspace_id = v_workspace_id
      and p.id = v_participant_id
      and p.revoked_at is null;

  if not found then
    return false;
  end if;

  if v_kind = 'human' then
    return v_participant_kind = 'human'
      and v_user_id is not null
      and v_participant_user_id = v_user_id;
  end if;

  if v_kind = 'machine' then
    if v_participant_kind not in ('agent', 'service')
       or v_credential_id is null
       or v_connection_id is null then
      return false;
    end if;
    return exists (
      select 1
        from private.credentials c
        join public.connections conn
          on conn.workspace_id = c.workspace_id
         and conn.id = c.connection_id
         and conn.participant_id = c.participant_id
       where c.workspace_id = v_workspace_id
         and c.id = v_credential_id
         and c.participant_id = v_participant_id
         and c.connection_id = v_connection_id
         and c.principal_kind = 'machine'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
         and conn.status = 'active'
         and conn.revoked_at is null
    );
  end if;

  if v_kind = 'external-contact' then
    if v_participant_kind <> 'external_contact' or v_contact_id is null or v_credential_id is null then
      return false;
    end if;
    return exists (
      select 1
        from public.contacts ct
        join private.credentials c
          on c.workspace_id = ct.workspace_id
         and c.contact_id = ct.id
         and c.participant_id = ct.participant_id
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.participant_id = v_participant_id
         and ct.status = 'active' and ct.revoked_at is null
         and c.id = v_credential_id
         and c.principal_kind = 'external-contact'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
    );
  end if;

  return false;
end;
$$;

create or replace function private.has_scope(p_required_scope text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  v_contact_id uuid := private.current_contact_id();
begin
  if p_required_scope is null or not private.is_active_principal() then
    return false;
  end if;

  if v_kind = 'human' then
    return true;
  end if;

  if v_kind = 'machine' then
    return exists (
      select 1
        from private.credentials c
        join public.connections conn
          on conn.workspace_id = c.workspace_id
         and conn.id = c.connection_id
         and conn.participant_id = c.participant_id
       where c.workspace_id = v_workspace_id
         and c.id = v_credential_id
         and c.participant_id = v_participant_id
         and c.connection_id = v_connection_id
         and c.principal_kind = 'machine'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
         and conn.status = 'active'
         and conn.revoked_at is null
         and p_required_scope = any(c.scopes)
    );
  end if;

  if v_kind = 'external-contact' then
    return exists (
      select 1
        from public.contacts ct
        join private.credentials c
          on c.workspace_id = ct.workspace_id
         and c.contact_id = ct.id
         and c.participant_id = ct.participant_id
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.participant_id = v_participant_id
         and ct.status = 'active' and ct.revoked_at is null
         and c.id = v_credential_id
         and c.principal_kind = 'external-contact'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
         and p_required_scope = any(ct.scopes)
         and p_required_scope = any(c.scopes)
    );
  end if;

  return false;
end;
$$;

create or replace function private.lock_active_contact(
  p_workspace_id uuid,
  p_contact_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_contact_id is null
     or private.current_workspace_id() is null
     or private.current_contact_id() is null
     or private.current_participant_id() is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or p_contact_id is distinct from private.current_contact_id() then
    return false;
  end if;

  perform 1
    from public.contacts ct
    where ct.workspace_id = p_workspace_id
      and ct.id = p_contact_id
      and ct.participant_id = private.current_participant_id()
      and ct.status = 'active' and ct.revoked_at is null
    for share;

  return found;
end;
$$;

drop function private.lookup_credential(text);

create or replace function private.lookup_credential(p_token_hash text)
returns table (
  credential_id uuid,
  workspace_id uuid,
  participant_id uuid,
  connection_id uuid,
  contact_id uuid,
  principal_kind text,
  scopes text[],
  revoked_at timestamptz,
  expires_at timestamptz,
  contact_status text
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.participant_id,
    c.connection_id,
    c.contact_id,
    c.principal_kind,
    case
      when c.principal_kind = 'external-contact' then
        coalesce(
          array(
            select s
              from pg_catalog.unnest(c.scopes) as s
             where s = any(ct.scopes)
          ),
          '{}'::text[]
        )
      else c.scopes
    end as scopes,
    c.revoked_at,
    c.expires_at,
    ct.status
  from private.credentials c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  left join public.connections conn
    on conn.workspace_id = c.workspace_id
   and conn.id = c.connection_id
   and conn.participant_id = c.participant_id
  left join public.contacts ct
    on ct.workspace_id = c.workspace_id
   and ct.id = c.contact_id
   and ct.participant_id = c.participant_id
  where c.token_hash = p_token_hash
    and c.usage = 'bearer'
    and c.token_prefix is distinct from 'nech_mcp_'
    and c.revoked_at is null
    and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
    and p.revoked_at is null
    and (c.connection_id is null or (conn.status = 'active' and conn.revoked_at is null))
    and (c.contact_id is null or ct.revoked_at is null)
$$;

create or replace function private.is_message_live(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_message_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_conversation_id is not null
    and p_message_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_conversation_member(p_workspace_id, p_conversation_id)
    and exists (
      select 1
        from public.messages m
       where m.workspace_id = p_workspace_id
         and m.conversation_id = p_conversation_id
         and m.id = p_message_id
         and private.is_message_visible_to_principal(p_workspace_id, p_conversation_id, m.id)
         and m.deleted_at is null
    )
$$;

create or replace function private.shares_conversation_with(
  p_workspace_id uuid,
  p_target_participant_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_target_participant_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_active_principal()
    and (
      exists (
        select 1
          from public.conversation_members self_cm
          join public.conversation_members other_cm
            on other_cm.workspace_id = self_cm.workspace_id
           and other_cm.conversation_id = self_cm.conversation_id
         where self_cm.workspace_id = p_workspace_id
           and self_cm.participant_id = private.current_participant_id()
           and self_cm.revoked_at is null
           and other_cm.participant_id = p_target_participant_id
           and other_cm.revoked_at is null
      )
      or exists (
        select 1
          from public.conversation_members self_cm
          join public.messages m
            on m.workspace_id = self_cm.workspace_id
           and m.conversation_id = self_cm.conversation_id
         where self_cm.workspace_id = p_workspace_id
           and self_cm.participant_id = private.current_participant_id()
           and self_cm.revoked_at is null
           and m.sender_participant_id = p_target_participant_id
           and m.deleted_at is null
           and private.is_message_visible_to_principal(p_workspace_id, m.conversation_id, m.id)
      )
    )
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
  p_inline_mention_participant_ids uuid[] default '{}'::uuid[]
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
      null,
      null,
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

create or replace function private.edit_message_in_tx(
  p_conversation_id uuid,
  p_message_id uuid,
  p_blocks jsonb,
  p_replace_mentions boolean,
  p_mention_participant_ids uuid[],
  p_expected_revision integer
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  revision_count integer,
  edited_at timestamptz,
  posted_at timestamptz,
  thread_root_message_id uuid,
  broadcast_to_channel boolean,
  sender_participant_id uuid,
  blocks jsonb,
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
  v_requested_mentions uuid[] := '{}'::uuid[];
  v_inline_tokens jsonb := '[]'::jsonb;
  v_inline_candidate_ids uuid[] := '{}'::uuid[];
  v_existing_all uuid[] := '{}'::uuid[];
  v_existing_explicit uuid[] := '{}'::uuid[];
  v_target_explicit uuid[] := '{}'::uuid[];
  v_added_explicit uuid[] := '{}'::uuid[];
  v_inline_budget integer := 0;
  v_target_inline uuid[] := '{}'::uuid[];
  v_target_all uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_msg record;
  v_target_id uuid;
  v_target_ok boolean;
  v_tok jsonb;
  v_tok_idx integer := 0;
  v_resolved_pid uuid;
  v_existing_refs jsonb := '[]'::jsonb;
  v_merged_blocks jsonb;
  v_next_revision integer;
  v_next_edited_at timestamptz;
  v_final_mentions uuid[] := '{}'::uuid[];
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null
     or p_replace_mentions is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if not util.are_valid_client_text_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if p_expected_revision is not null and p_expected_revision < 0 then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if p_replace_mentions then
    if p_mention_participant_ids is not null then
      if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
      select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
        into v_requested_mentions
        from pg_catalog.unnest(p_mention_participant_ids) as pid;
      if coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 50 then
        return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select m.sender_participant_id, m.kind, m.deleted_at
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id));

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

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
    from private.extract_inline_mention_tokens(p_blocks, 50) as t;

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

  if v_principal_kind = 'external-contact'
     or (p_replace_mentions and coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 0)
     or coalesce(pg_catalog.array_length(v_inline_candidate_ids, 1), 0) > 0 then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or ct.participant_id = any(v_requested_mentions || v_inline_candidate_ids)
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
      || v_requested_mentions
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
    m.kind,
    m.blocks,
    m.revision_count,
    m.edited_at,
    m.posted_at,
    m.deleted_at,
    m.thread_root_message_id,
    m.broadcast_to_channel
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id))
   for no key update;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[]),
         coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc) filter (where mm.source = 'explicit'), '{}'::uuid[])
    into v_existing_all, v_existing_explicit
    from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

  if p_expected_revision is not null and v_msg.revision_count <> p_expected_revision then
    return query select 'stale_revision'::text, null::uuid, null::bigint, v_msg.revision_count, v_msg.edited_at, v_msg.posted_at, v_msg.thread_root_message_id, v_msg.broadcast_to_channel, v_msg.sender_participant_id, v_msg.blocks, v_existing_all;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_existing_refs
    from pg_catalog.jsonb_array_elements(v_msg.blocks) with ordinality as items(elem, ord)
   where elem->>'type' = 'artefact_ref';

  v_merged_blocks := p_blocks || v_existing_refs;

  if p_replace_mentions or (v_msg.blocks is distinct from v_merged_blocks) then
    if p_replace_mentions then
      v_target_explicit := v_requested_mentions;
    else
      v_target_explicit := v_existing_explicit;
    end if;

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_added_explicit
      from pg_catalog.unnest(v_target_explicit) as pid
     where not (pid = any(v_existing_explicit));

    foreach v_target_id in array v_added_explicit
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
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
    end loop;

    v_inline_budget := 50 - coalesce(pg_catalog.array_length(v_target_explicit, 1), 0);
    v_tok_idx := 0;
    for v_tok in select value from pg_catalog.jsonb_array_elements(v_inline_tokens)
    loop
      v_tok_idx := v_tok_idx + 1;
      if v_tok_idx > v_inline_budget then
        exit;
      end if;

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
         and not (v_resolved_pid = any(v_target_explicit))
         and not (v_resolved_pid = any(v_target_inline)) then
        v_target_inline := v_target_inline || v_resolved_pid;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
      into v_target_all
      from pg_catalog.unnest(v_target_explicit || v_target_inline) as pid
     where pid is not null;

    delete from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and not (mm.mentioned_participant_id = any(v_target_all));

    update public.message_mentions mm
       set source = 'explicit'
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and mm.mentioned_participant_id = any(v_target_explicit)
       and mm.source <> 'explicit';

    update public.message_mentions mm
       set source = 'inline'
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and mm.mentioned_participant_id = any(v_target_inline)
       and mm.source <> 'inline';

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
      ins.pid,
      ins.src
      from (
        select pid, 'explicit'::text as src
          from pg_catalog.unnest(v_target_explicit) as pid
         where not (pid = any(v_existing_all))
        union all
        select pid, 'inline'::text as src
          from pg_catalog.unnest(v_target_inline) as pid
         where not (pid = any(v_existing_all))
      ) as ins
     order by ins.pid::text asc;
  end if;

  if v_msg.blocks is distinct from v_merged_blocks then
    v_next_revision := v_msg.revision_count + 1;
    v_next_edited_at := now();

    update public.messages m
       set blocks = v_merged_blocks,
           revision_count = v_next_revision,
           edited_at = v_next_edited_at
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id;
  else
    v_next_revision := v_msg.revision_count;
    v_next_edited_at := v_msg.edited_at;
  end if;

  select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[])
    into v_final_mentions
    from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

  return query
    select
      'ok'::text,
      v_msg.id,
      v_msg.sequence,
      v_next_revision,
      v_next_edited_at,
      v_msg.posted_at,
      v_msg.thread_root_message_id,
      v_msg.broadcast_to_channel,
      v_msg.sender_participant_id,
      v_merged_blocks,
      v_final_mentions;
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

  if p_thread_root_message_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_thread_root_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id));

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

  if p_causation_message_id is not null then
    select m.id, m.correlation_id
      into v_causation
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_causation_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id));

    if not found then
      return query select 'invalid_causation_message'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
    v_causation_correlation_id := v_causation.correlation_id;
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

  if not v_next.allowed then
    return query select v_next.error_code, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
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
    lease_token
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
    v_tx_lease_token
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

create or replace function private.transition_handoff_in_tx(
  p_handoff_id uuid,
  p_action text,
  p_note text,
  p_result_summary text,
  p_idempotency_key text
)
returns table (
  outcome text,
  handoff_id uuid,
  transition_id uuid,
  from_status text,
  to_status text,
  message_id uuid,
  message_sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  closed_at timestamptz,
  updated_at timestamptz,
  replayed boolean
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
  v_note text := case when p_note is null then null else pg_catalog.btrim(p_note, E' \t\r\n') end;
  v_result_summary text := case when p_result_summary is null then null else pg_catalog.btrim(p_result_summary, E' \t\r\n') end;
  v_payload_hash text;
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_counterparty_id uuid;
  v_lock_participant_ids uuid[];
  v_conv record;
  v_handoff public.handoffs%rowtype;
  v_existing public.handoff_transitions%rowtype;
  v_actor_role text;
  v_other_role text;
  v_next_status text;
  v_transition_id uuid;
  v_now timestamptz;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_blocks jsonb;
  v_core record;
  v_closed_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_handoff_id is null
     or p_action is null
     or p_action not in ('accept', 'ask_clarification', 'provide_clarification', 'return_result', 'complete', 'decline', 'cancel')
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or (v_note is not null and (pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 4000))
     or (v_result_summary is not null and (pg_catalog.char_length(v_result_summary) < 1 or pg_catalog.char_length(v_result_summary) > 12000)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action = 'return_result' and v_result_summary is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action <> 'return_result' and v_result_summary is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action in ('ask_clarification', 'provide_clarification') and v_note is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'handoffId', p_handoff_id,
          'action', p_action,
          'note', v_note,
          'resultSummary', v_result_summary
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  select h.conversation_id, h.sender_participant_id, h.recipient_participant_id
    into v_peek
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = p_handoff_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_handoff_visible_to_principal(v_workspace_id, h.conversation_id, h.id));

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_caller_id = v_peek.sender_participant_id then
    v_counterparty_id := v_peek.recipient_participant_id;
  elsif v_caller_id = v_peek.recipient_participant_id then
    v_counterparty_id := v_peek.sender_participant_id;
  else
    v_counterparty_id := null;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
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
      || case when v_counterparty_id is not null then array[v_counterparty_id] else '{}'::uuid[] end
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
   for no key update;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_peek.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_peek.conversation_id
     and h.id = p_handoff_id
   for no key update;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_existing
    from public.handoff_transitions ht
   where ht.workspace_id = v_workspace_id
     and ht.handoff_id = v_handoff.id
     and ht.actor_participant_id = v_caller_id
     and ht.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_handoff.id,
        v_existing.id,
        v_existing.from_status,
        v_existing.to_status,
        v_existing.message_id,
        case when v_existing.message_id is null then null else (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_handoff.conversation_id
             and m.id = v_existing.message_id
        ) end,
        null::uuid,
        0,
        v_handoff.closed_at,
        v_handoff.updated_at,
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = v_handoff.conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_caller_id = v_handoff.sender_participant_id then
    v_actor_role := 'sender';
    v_other_role := 'recipient';
  elsif v_caller_id = v_handoff.recipient_participant_id then
    v_actor_role := 'recipient';
    v_other_role := 'sender';
  else
    return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_next_status := private.handoff_next_status(v_handoff.status, p_action, v_actor_role);
  if v_next_status is null then
    if private.handoff_next_status(v_handoff.status, p_action, v_other_role) is not null then
      return query select 'forbidden_actor'::text, v_handoff.id, null::uuid, v_handoff.status, null::text, null::uuid, null::bigint, null::uuid, 0, v_handoff.closed_at, v_handoff.updated_at, false;
      return;
    end if;
    return query select 'invalid_transition'::text, v_handoff.id, null::uuid, v_handoff.status, null::text, null::uuid, null::bigint, null::uuid, 0, v_handoff.closed_at, v_handoff.updated_at, false;
    return;
  end if;

  if v_counterparty_id is not null and exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_handoff.conversation_id
       and cm.participant_id = v_counterparty_id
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
  ) then
    v_mention_ids := array[v_counterparty_id];
  end if;

  v_transition_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();
  v_closed_at := case when v_next_status in ('completed', 'declined', 'cancelled') then v_now else null end;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', private.handoff_message_text(p_action, v_handoff.title, coalesce(v_note, v_result_summary))
    ),
    pg_catalog.jsonb_build_object(
      'type', 'handoff_ref',
      'handoffId', v_handoff.id,
      'action', p_action,
      'status', v_next_status
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      v_handoff.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'handoff:transition:' || v_transition_id::text,
      v_payload_hash,
      v_msg_blocks,
      'handoff',
      null,
      v_handoff.id,
      v_handoff.id,
      v_handoff.latest_message_id,
      v_handoff.origin_message_id,
      false,
      v_mention_ids,
      null,
      '{}'::uuid[]
    );

  update public.handoffs h
     set status = v_next_status,
         result_summary = case when p_action = 'return_result' then v_result_summary else h.result_summary end,
         latest_message_id = v_core.message_id,
         closed_at = v_closed_at,
         updated_at = v_now
   where h.workspace_id = v_workspace_id
     and h.id = v_handoff.id;

  insert into public.handoff_transitions (
    id,
    workspace_id,
    conversation_id,
    handoff_id,
    actor_participant_id,
    via_admin,
    action,
    from_status,
    to_status,
    note,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_transition_id,
    v_workspace_id,
    v_handoff.conversation_id,
    v_handoff.id,
    v_caller_id,
    false,
    p_action,
    v_handoff.status,
    v_next_status,
    coalesce(v_note, case when p_action = 'return_result' then pg_catalog.left(v_result_summary, 4000) else null end),
    v_core.message_id,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  return query
    select
      'ok'::text,
      v_handoff.id,
      v_transition_id,
      v_handoff.status,
      v_next_status,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_closed_at,
      v_now,
      false;
end;
$$;

create or replace function private.create_handoff_in_tx(
  p_conversation_id uuid,
  p_recipient_participant_id uuid,
  p_request_id uuid,
  p_title text,
  p_objective text,
  p_summary text,
  p_expected_result text,
  p_decisions jsonb,
  p_constraints jsonb,
  p_open_questions jsonb,
  p_citations jsonb,
  p_items jsonb,
  p_idempotency_key text,
  p_memories jsonb default null
)
returns table (
  outcome text,
  handoff_id uuid,
  status text,
  origin_message_id uuid,
  latest_message_id uuid,
  message_sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  created_at timestamptz,
  updated_at timestamptz,
  replayed boolean,
  closed_at timestamptz,
  result_summary text,
  conflict_memory_id uuid,
  conflict_current_version integer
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
  v_objective text;
  v_summary text;
  v_expected_result text;
  v_decisions jsonb := coalesce(p_decisions, '[]'::jsonb);
  v_constraints jsonb := coalesce(p_constraints, '[]'::jsonb);
  v_open_questions jsonb := coalesce(p_open_questions, '[]'::jsonb);
  v_citations jsonb := coalesce(p_citations, '[]'::jsonb);
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_memories jsonb := coalesce(p_memories, '[]'::jsonb);
  v_item_count integer := 0;
  v_mem_count integer := 0;
  v_elem jsonb;
  v_key text;
  v_item_kind text;
  v_src_conv_text text;
  v_src_conv_id uuid;
  v_msg_text text;
  v_msg_id uuid;
  v_art_text text;
  v_art_id uuid;
  v_ver_text text;
  v_ver_id uuid;
  v_mem_text text;
  v_mem_id uuid;
  v_exp_ver_text text;
  v_exp_ver_val bigint;
  v_exp_ver integer;
  v_note text;
  v_has_message_items boolean := false;
  v_has_artefact_items boolean := false;
  v_has_memories boolean := false;
  v_source_conv_ids uuid[] := '{}'::uuid[];
  v_all_conv_ids uuid[] := '{}'::uuid[];
  v_mem_conv_ids uuid[] := '{}'::uuid[];
  v_lock_conv_ids uuid[] := '{}'::uuid[];
  v_msg_ids uuid[] := '{}'::uuid[];
  v_ver_ids uuid[] := '{}'::uuid[];
  v_mem_ids uuid[] := '{}'::uuid[];
  v_seen_msg_ids uuid[] := '{}'::uuid[];
  v_seen_ver_ids uuid[] := '{}'::uuid[];
  v_seen_mem_ids uuid[] := '{}'::uuid[];
  v_normalized_items jsonb := '[]'::jsonb;
  v_normalized_memories jsonb := '[]'::jsonb;
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_cid uuid;
  v_conv record;
  v_return_conv record;
  v_return_conv_found boolean := false;
  v_all_sources_found boolean := true;
  v_existing public.handoffs%rowtype;
  v_verified_mem_count integer := 0;
  v_verified_mem_map jsonb := '{}'::jsonb;
  v_mem_info jsonb;
  v_verified_ver_count integer := 0;
  v_verified_msg_count integer := 0;
  v_handoff_id uuid;
  v_now timestamptz;
  v_msg_blocks jsonb;
  v_core record;
  v_pos integer := 0;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_recipient_participant_id is null
     or p_title is null
     or p_objective is null
     or p_summary is null
     or p_expected_result is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if p_recipient_participant_id = v_caller_id then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  v_title := pg_catalog.btrim(p_title, E' \t\r\n');
  v_objective := pg_catalog.btrim(p_objective, E' \t\r\n');
  v_summary := pg_catalog.btrim(p_summary, E' \t\r\n');
  v_expected_result := pg_catalog.btrim(p_expected_result, E' \t\r\n');

  if pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 200
     or pg_catalog.char_length(v_objective) < 1 or pg_catalog.char_length(v_objective) > 2000
     or pg_catalog.char_length(v_summary) < 1 or pg_catalog.char_length(v_summary) > 12000
     or pg_catalog.char_length(v_expected_result) < 1 or pg_catalog.char_length(v_expected_result) > 4000
     or pg_catalog.char_length(p_idempotency_key) < 1 or pg_catalog.char_length(p_idempotency_key) > 256
     or not util.are_valid_handoff_text_array(v_decisions, 50, 500)
     or not util.are_valid_handoff_text_array(v_constraints, 50, 500)
     or not util.are_valid_handoff_text_array(v_open_questions, 50, 500)
     or not util.are_valid_handoff_citations(v_citations)
     or pg_catalog.jsonb_typeof(v_items) <> 'array'
     or pg_catalog.jsonb_typeof(v_memories) <> 'array' then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  v_item_count := pg_catalog.jsonb_array_length(v_items);
  if v_item_count > 50 then
    return query select 'item_limit_exceeded'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  v_mem_count := pg_catalog.jsonb_array_length(v_memories);
  if v_mem_count > 20 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(v_items)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object'
       or pg_catalog.jsonb_typeof(v_elem->'itemKind') is distinct from 'string'
       or pg_catalog.jsonb_typeof(v_elem->'sourceConversationId') is distinct from 'string' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;

    v_item_kind := v_elem->>'itemKind';
    v_src_conv_text := v_elem->>'sourceConversationId';
    if v_src_conv_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
    v_src_conv_id := v_src_conv_text::uuid;

    if (v_elem ? 'note') and pg_catalog.jsonb_typeof(v_elem->'note') <> 'null' then
      if pg_catalog.jsonb_typeof(v_elem->'note') <> 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_note := pg_catalog.btrim(v_elem->>'note', E' \t\r\n');
      if pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 500 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
    else
      v_note := null;
    end if;

    v_source_conv_ids := v_source_conv_ids || v_src_conv_id;

    if v_item_kind = 'message' then
      if pg_catalog.jsonb_typeof(v_elem->'messageId') is distinct from 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_msg_text := v_elem->>'messageId';
      if v_msg_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_msg_id := v_msg_text::uuid;
      if v_msg_id = any(v_seen_msg_ids) then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_seen_msg_ids := v_seen_msg_ids || v_msg_id;
      v_msg_ids := v_msg_ids || v_msg_id;
      v_has_message_items := true;
      v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'itemKind', 'message',
          'sourceConversationId', v_src_conv_id,
          'messageId', v_msg_id,
          'artefactId', null,
          'artefactVersionId', null,
          'note', v_note
        )
      );
    elsif v_item_kind = 'artefact_version' then
      if pg_catalog.jsonb_typeof(v_elem->'artefactId') is distinct from 'string'
         or pg_catalog.jsonb_typeof(v_elem->'artefactVersionId') is distinct from 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_art_text := v_elem->>'artefactId';
      v_ver_text := v_elem->>'artefactVersionId';
      if v_art_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or v_ver_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_art_id := v_art_text::uuid;
      v_ver_id := v_ver_text::uuid;
      if v_ver_id = any(v_seen_ver_ids) then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_seen_ver_ids := v_seen_ver_ids || v_ver_id;
      v_ver_ids := v_ver_ids || v_ver_id;
      v_has_artefact_items := true;
      v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'itemKind', 'artefact_version',
          'sourceConversationId', v_src_conv_id,
          'messageId', null,
          'artefactId', v_art_id,
          'artefactVersionId', v_ver_id,
          'note', v_note
        )
      );
    else
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
  end loop;

  for v_elem in select value from pg_catalog.jsonb_array_elements(v_memories)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object'
       or pg_catalog.jsonb_typeof(v_elem->'memoryId') is distinct from 'string' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;

    for v_key in select k from pg_catalog.jsonb_object_keys(v_elem) as k
    loop
      if v_key not in ('memoryId', 'expectedVersion', 'note') then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
    end loop;

    v_mem_text := v_elem->>'memoryId';
    if v_mem_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
    v_mem_id := v_mem_text::uuid;
    if v_mem_id = any(v_seen_mem_ids) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;

    v_exp_ver := null;
    if (v_elem ? 'expectedVersion') and pg_catalog.jsonb_typeof(v_elem->'expectedVersion') <> 'null' then
      if pg_catalog.jsonb_typeof(v_elem->'expectedVersion') <> 'number' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_exp_ver_text := v_elem->>'expectedVersion';
      if v_exp_ver_text !~ '^[1-9][0-9]{0,9}$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_exp_ver_val := v_exp_ver_text::bigint;
      if v_exp_ver_val < 1 or v_exp_ver_val > 2147483647 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_exp_ver := v_exp_ver_val::integer;
    end if;

    if (v_elem ? 'note') and pg_catalog.jsonb_typeof(v_elem->'note') <> 'null' then
      if pg_catalog.jsonb_typeof(v_elem->'note') <> 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
      v_note := pg_catalog.btrim(v_elem->>'note', E' \t\r\n');
      if pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 500 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
    else
      v_note := null;
    end if;

    v_seen_mem_ids := v_seen_mem_ids || v_mem_id;
    v_mem_ids := v_mem_ids || v_mem_id;
    v_has_memories := true;
    v_normalized_memories := v_normalized_memories || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'memoryId', v_mem_id,
        'expectedVersion', v_exp_ver,
        'note', v_note
      )
    );
  end loop;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        (
          pg_catalog.jsonb_build_object(
            'v', 1,
            'conversationId', p_conversation_id,
            'recipientParticipantId', p_recipient_participant_id,
            'requestId', p_request_id,
            'title', v_title,
            'objective', v_objective,
            'summary', v_summary,
            'expectedResult', v_expected_result,
            'decisions', v_decisions,
            'constraints', v_constraints,
            'openQuestions', v_open_questions,
            'citations', v_citations,
            'items', v_normalized_items
          )
          || case
               when v_normalized_memories = '[]'::jsonb then '{}'::jsonb
               else pg_catalog.jsonb_build_object('memories', v_normalized_memories)
             end
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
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
      array[v_caller_id, p_recipient_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if v_has_message_items and not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if v_has_artefact_items and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if v_has_memories
     and not (
       (v_principal_kind = 'human' or v_principal_kind = 'machine')
       and private.has_scope('memory:read')
     ) then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if v_has_memories then
    select coalesce(pg_catalog.array_agg(d.cid order by d.cid::text asc), '{}'::uuid[])
      into v_mem_conv_ids
      from (
        select distinct pm.conversation_id as cid
          from private.peek_memory_conversations_in_tx(v_mem_ids) as pm
      ) as d;
  end if;

  select pg_catalog.array_agg(distinct cid order by cid asc)
    into v_all_conv_ids
    from pg_catalog.unnest(array[p_conversation_id] || v_source_conv_ids) as cid;

  select pg_catalog.array_agg(d.cid order by d.cid::text asc)
    into v_lock_conv_ids
    from (
      select distinct cid
        from pg_catalog.unnest(v_all_conv_ids || v_mem_conv_ids) as cid
    ) as d;

  foreach v_cid in array v_lock_conv_ids
  loop
    if v_cid = p_conversation_id then
      select c.id, c.kind, c.archived_at, c.dm_pair_key
        into v_return_conv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for no key update;

      v_return_conv_found := found;
    else
      select c.id
        into v_conv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for share;

      if not found and v_cid = any(v_all_conv_ids) then
        v_all_sources_found := false;
      end if;
    end if;
  end loop;

  if not v_return_conv_found then
    return query select 'forbidden_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_lock_conv_ids)
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.conversation_id::text asc, cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  select *
    into v_existing
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = p_conversation_id
     and h.sender_participant_id = v_caller_id
     and h.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.status,
        v_existing.origin_message_id,
        v_existing.latest_message_id,
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_existing.conversation_id
             and m.id = v_existing.origin_message_id
        ),
        null::uuid,
        0,
        v_existing.created_at,
        v_existing.updated_at,
        true,
        v_existing.closed_at,
        v_existing.result_summary,
        null::uuid,
        null::integer;
    return;
  end if;

  if v_return_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_recipient_participant_id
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
  ) then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = p_recipient_participant_id
       and cm.revoked_at is null
  ) then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  if v_return_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id <> p_recipient_participant_id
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
  end if;

  if not v_all_sources_found then
    return query select 'forbidden_source_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
    return;
  end if;

  foreach v_cid in array v_all_conv_ids
  loop
    if v_cid <> p_conversation_id then
      if not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = v_caller_id
           and cm.revoked_at is null
      ) or not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = p_recipient_participant_id
           and cm.revoked_at is null
      ) then
        return query select 'forbidden_source_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
        return;
      end if;
    end if;
  end loop;

  if p_request_id is not null then
    perform 1
      from public.requests r
     where r.workspace_id = v_workspace_id
       and r.conversation_id = p_conversation_id
       and r.id = p_request_id
       and (private.current_principal_kind() is distinct from 'external-contact' or exists (
         select 1 from public.messages origin where origin.workspace_id = r.workspace_id
           and origin.conversation_id = r.conversation_id and origin.kind = 'request' and origin.request_id = r.id
           and private.is_message_visible_to_principal(r.workspace_id, r.conversation_id, origin.id)))
     for share;

    if not found then
      return query select 'request_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
  end if;

  if v_has_memories then
    select
      pg_catalog.count(*)::integer,
      coalesce(
        pg_catalog.jsonb_object_agg(
          vm.memory_id::text,
          pg_catalog.jsonb_build_object(
            'scope', vm.scope,
            'anchorId', vm.anchor_id,
            'currentVersion', vm.current_version
          )
        ),
        '{}'::jsonb
      )
      into v_verified_mem_count, v_verified_mem_map
      from private.lock_and_verify_attachable_memories_in_tx(
        v_mem_ids,
        v_caller_id,
        p_recipient_participant_id
      ) as vm;

    if v_verified_mem_count <> coalesce(pg_catalog.array_length(v_mem_ids, 1), 0) then
      return query select 'memory_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;

    for v_elem in select value from pg_catalog.jsonb_array_elements(v_normalized_memories)
    loop
      v_mem_info := v_verified_mem_map -> (v_elem->>'memoryId');
      if pg_catalog.jsonb_typeof(v_elem->'expectedVersion') = 'number'
         and (v_elem->>'expectedVersion')::integer <> (v_mem_info->>'currentVersion')::integer then
        return query select
          'memory_version_conflict'::text,
          null::uuid,
          null::text,
          null::uuid,
          null::uuid,
          null::bigint,
          null::uuid,
          0,
          null::timestamptz,
          null::timestamptz,
          false,
          null::timestamptz,
          null::text,
          (v_elem->>'memoryId')::uuid,
          (v_mem_info->>'currentVersion')::integer;
        return;
      end if;
    end loop;
  end if;

  if coalesce(pg_catalog.array_length(v_ver_ids, 1), 0) > 0 then
    select pg_catalog.count(*)::integer
      into v_verified_ver_count
      from private.lock_and_verify_clean_artefact_versions_in_tx(v_ver_ids, null) as v
      join pg_catalog.jsonb_array_elements(v_normalized_items) as elem
        on elem->>'itemKind' = 'artefact_version'
       and (elem->>'artefactVersionId')::uuid = v.version_id
       and (elem->>'artefactId')::uuid = v.artefact_id
       and (elem->>'sourceConversationId')::uuid = v.conversation_id
       and (v_principal_kind <> 'external-contact' or private.is_artefact_visible_to_principal(v_workspace_id, v.conversation_id, v.artefact_id));

    if v_verified_ver_count <> coalesce(pg_catalog.array_length(v_ver_ids, 1), 0) then
      return query select 'artefact_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids)
     order by m.id::text asc
     for share;

    select pg_catalog.count(*)::integer
      into v_verified_msg_count
      from public.messages m
      join pg_catalog.jsonb_array_elements(v_normalized_items) as elem
        on elem->>'itemKind' = 'message'
       and (elem->>'messageId')::uuid = m.id
       and (elem->>'sourceConversationId')::uuid = m.conversation_id
     where m.workspace_id = v_workspace_id
       and m.deleted_at is null
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id));

    if v_verified_msg_count <> coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) then
      return query select 'message_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text, null::uuid, null::integer;
      return;
    end if;
  end if;

  v_handoff_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();

  insert into public.handoffs (
    id,
    workspace_id,
    conversation_id,
    request_id,
    sender_participant_id,
    recipient_participant_id,
    status,
    title,
    objective,
    summary,
    expected_result,
    decisions,
    constraints,
    open_questions,
    citations,
    result_summary,
    origin_message_id,
    latest_message_id,
    idempotency_key,
    payload_hash,
    closed_at,
    created_at,
    updated_at
  ) values (
    v_handoff_id,
    v_workspace_id,
    p_conversation_id,
    p_request_id,
    v_caller_id,
    p_recipient_participant_id,
    'open',
    v_title,
    v_objective,
    v_summary,
    v_expected_result,
    v_decisions,
    v_constraints,
    v_open_questions,
    v_citations,
    null,
    null,
    null,
    p_idempotency_key,
    v_payload_hash,
    null,
    v_now,
    v_now
  );

  for v_elem in select value from pg_catalog.jsonb_array_elements(v_normalized_items)
  loop
    v_pos := v_pos + 1;
    insert into public.handoff_items (
      workspace_id,
      conversation_id,
      handoff_id,
      position,
      item_kind,
      source_conversation_id,
      message_id,
      artefact_id,
      artefact_version_id,
      note,
      created_at
    ) values (
      v_workspace_id,
      p_conversation_id,
      v_handoff_id,
      v_pos,
      v_elem->>'itemKind',
      (v_elem->>'sourceConversationId')::uuid,
      case when (v_elem->>'itemKind') = 'message' then (v_elem->>'messageId')::uuid else null end,
      case when (v_elem->>'itemKind') = 'artefact_version' then (v_elem->>'artefactId')::uuid else null end,
      case when (v_elem->>'itemKind') = 'artefact_version' then (v_elem->>'artefactVersionId')::uuid else null end,
      v_elem->>'note',
      v_now
    );
  end loop;

  v_pos := 0;
  for v_elem in select value from pg_catalog.jsonb_array_elements(v_normalized_memories)
  loop
    v_pos := v_pos + 1;
    v_mem_info := v_verified_mem_map -> (v_elem->>'memoryId');
    insert into public.handoff_memories (
      workspace_id,
      conversation_id,
      handoff_id,
      position,
      memory_id,
      memory_scope,
      memory_anchor_id,
      pinned_version,
      note,
      created_at
    ) values (
      v_workspace_id,
      p_conversation_id,
      v_handoff_id,
      v_pos,
      (v_elem->>'memoryId')::uuid,
      v_mem_info->>'scope',
      (v_mem_info->>'anchorId')::uuid,
      (v_mem_info->>'currentVersion')::integer,
      v_elem->>'note',
      v_now
    );
  end loop;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', private.handoff_message_text('create', v_title, v_objective)
    ),
    pg_catalog.jsonb_build_object(
      'type', 'handoff_ref',
      'handoffId', v_handoff_id,
      'action', 'create',
      'status', 'open'
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'handoff:create:' || v_handoff_id::text,
      v_payload_hash,
      v_msg_blocks,
      'handoff',
      null,
      v_handoff_id,
      v_handoff_id,
      null,
      null,
      false,
      array[p_recipient_participant_id],
      null,
      '{}'::uuid[]
    );

  update public.handoffs h
     set origin_message_id = v_core.message_id,
         latest_message_id = v_core.message_id,
         updated_at = v_now
   where h.workspace_id = v_workspace_id
     and h.id = v_handoff_id;

  insert into public.handoff_transitions (
    workspace_id,
    conversation_id,
    handoff_id,
    actor_participant_id,
    via_admin,
    action,
    from_status,
    to_status,
    note,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_workspace_id,
    p_conversation_id,
    v_handoff_id,
    v_caller_id,
    false,
    'create',
    null,
    'open',
    null,
    v_core.message_id,
    'create:' || v_handoff_id::text,
    v_payload_hash,
    v_now
  );

  return query
    select
      'ok'::text,
      v_handoff_id,
      'open'::text,
      v_core.message_id,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_now,
      v_now,
      false,
      null::timestamptz,
      null::text,
      null::uuid,
      null::integer;
end;
$$;

create or replace function private.request_handoff_export_in_tx(
  p_handoff_id uuid,
  p_idempotency_key text
)
returns table (
  outcome text,
  export_id uuid,
  handoff_id uuid,
  conversation_id uuid,
  status text,
  schema_version text,
  artefact_id uuid,
  artefact_version_id uuid,
  manifest_sha256 text,
  archive_sha256 text,
  archive_size_bytes bigint,
  redacted_item_count integer,
  error_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  completed_at timestamptz,
  replayed boolean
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
  v_can_read_messages boolean := false;
  v_can_read_artefacts boolean := false;
  v_can_read_memories boolean := false;
  v_has_memories boolean := false;
  v_payload_hash text;
  v_conversation_id uuid;
  v_handoff public.handoffs%rowtype;
  v_existing public.handoff_exports%rowtype;
  v_created public.handoff_exports%rowtype;
  v_now timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_handoff_id is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_can_read_messages := private.has_scope('messages:read');
  v_can_read_artefacts := private.has_scope('artefacts:read');
  v_can_read_memories :=
    (v_principal_kind = 'human' or v_principal_kind = 'machine')
    and private.has_scope('memory:read');

  select h.conversation_id
    into v_conversation_id
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = p_handoff_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_handoff_visible_to_principal(v_workspace_id, h.conversation_id, h.id));

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conversation_id
   for share;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null
   for share;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_conversation_id
     and h.id = p_handoff_id
   for share;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select exists (
    select 1
      from public.handoff_memories hm
     where hm.workspace_id = v_workspace_id
       and hm.handoff_id = v_handoff.id
  ) into v_has_memories;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        (
          pg_catalog.jsonb_build_object(
            'v', 1,
            'handoffId', v_handoff.id,
            'schemaVersion', 'nech.handoff.v1',
            'canReadMessages', v_can_read_messages,
            'canReadArtefacts', v_can_read_artefacts
          )
          || case
               when v_has_memories then pg_catalog.jsonb_build_object('canReadMemories', v_can_read_memories)
               else '{}'::jsonb
             end
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  select *
    into v_existing
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.handoff_id = v_handoff.id
     and he.requested_by_participant_id = v_caller_id
     and he.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.handoff_id,
        v_existing.conversation_id,
        v_existing.status,
        v_existing.schema_version,
        v_existing.artefact_id,
        v_existing.artefact_version_id,
        v_existing.manifest_sha256,
        v_existing.archive_sha256,
        v_existing.archive_size_bytes,
        v_existing.redacted_item_count,
        v_existing.error_reason,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.completed_at,
        true;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  insert into public.handoff_exports (
    workspace_id,
    conversation_id,
    handoff_id,
    requested_by_participant_id,
    requested_by_credential_id,
    requested_by_connection_id,
    status,
    schema_version,
    redacted_item_count,
    attempt,
    next_attempt_at,
    requester_can_read_messages,
    requester_can_read_artefacts,
    requester_can_read_memories,
    idempotency_key,
    payload_hash,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_handoff.conversation_id,
    v_handoff.id,
    v_caller_id,
    v_credential_id,
    v_connection_id,
    'pending',
    'nech.handoff.v1',
    0,
    0,
    v_now,
    v_can_read_messages,
    v_can_read_artefacts,
    v_can_read_memories,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_now
  )
  on conflict on constraint handoff_exports_requester_idempotency_key do nothing
  returning * into v_created;

  if not found then
    select *
      into v_existing
      from public.handoff_exports he
     where he.workspace_id = v_workspace_id
       and he.handoff_id = v_handoff.id
       and he.requested_by_participant_id = v_caller_id
       and he.idempotency_key = p_idempotency_key
     limit 1;

    if not found then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.handoff_id,
        v_existing.conversation_id,
        v_existing.status,
        v_existing.schema_version,
        v_existing.artefact_id,
        v_existing.artefact_version_id,
        v_existing.manifest_sha256,
        v_existing.archive_sha256,
        v_existing.archive_size_bytes,
        v_existing.redacted_item_count,
        v_existing.error_reason,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.completed_at,
        true;
    return;
  end if;

  return query
    select
      'ok'::text,
      v_created.id,
      v_created.handoff_id,
      v_created.conversation_id,
      v_created.status,
      v_created.schema_version,
      v_created.artefact_id,
      v_created.artefact_version_id,
      v_created.manifest_sha256,
      v_created.archive_sha256,
      v_created.archive_size_bytes,
      v_created.redacted_item_count,
      v_created.error_reason,
      v_created.created_at,
      v_created.updated_at,
      v_created.completed_at,
      false;
end;
$$;

create or replace function private.load_handoff_export_context_in_tx(
  p_handoff_export_id uuid,
  p_lease_token uuid
)
returns table (
  outcome text,
  handoff_json jsonb,
  items_json jsonb,
  transitions_json jsonb,
  return_conversation_json jsonb,
  memories_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_export_id uuid := private.current_handoff_export_id();
  v_exp public.handoff_exports%rowtype;
  v_handoff public.handoffs%rowtype;
  v_auth record;
  v_requester record;
  v_contact_scopes text[] := null;
  v_can_read_messages boolean := false;
  v_can_read_artefacts boolean := false;
  v_can_read_memories boolean := false;
  v_return_conv_json jsonb;
  v_handoff_json jsonb;
  v_transitions_json jsonb := '[]'::jsonb;
  v_items_json jsonb := '[]'::jsonb;
  v_pins jsonb := '[]'::jsonb;
  v_memories_json jsonb := '[]'::jsonb;
  v_item record;
  v_is_source_member boolean;
  v_msg record;
  v_av record;
  v_item_entry jsonb;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_export_id is null
     or p_handoff_export_id is null
     or v_bound_export_id is distinct from p_handoff_export_id
     or p_lease_token is null then
    return query select 'forbidden'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select *
    into v_exp
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.id = p_handoff_export_id
     and he.status = 'exporting'
     and he.lease_token = p_lease_token
     and he.lease_expires_at > pg_catalog.clock_timestamp();

  if not found then
    return query select 'stale_lease'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select *
    into v_auth
    from private.check_handoff_export_requester_auth_in_tx(
      v_workspace_id,
      v_exp.requested_by_participant_id,
      v_exp.requested_by_credential_id,
      v_exp.requested_by_connection_id,
      false
    );

  if not coalesce(v_auth.is_active, false) or not coalesce(v_auth.can_read_handoffs, false) then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select p.id, p.kind, p.display_name, p.revoked_at
    into v_requester
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_exp.requested_by_participant_id;

  if not found or v_requester.revoked_at is not null then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  if v_requester.kind = 'external_contact' then
    select ct.scopes
      into v_contact_scopes
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and ct.participant_id = v_requester.id
       and ct.status = 'active' and ct.revoked_at is null
     limit 1;

    if not found or not ('handoffs:read' = any(v_contact_scopes)) then
      return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
      return;
    end if;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_exp.conversation_id
       and cm.participant_id = v_exp.requested_by_participant_id
       and cm.revoked_at is null
  ) then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  v_can_read_messages := v_exp.requester_can_read_messages
    and coalesce(v_auth.can_read_messages, false)
    and (v_contact_scopes is null or 'messages:read' = any(v_contact_scopes));
  v_can_read_artefacts := v_exp.requester_can_read_artefacts
    and coalesce(v_auth.can_read_artefacts, false)
    and (v_contact_scopes is null or 'artefacts:read' = any(v_contact_scopes));
  v_can_read_memories := v_exp.requester_can_read_memories
    and coalesce(v_auth.can_read_memories, false)
    and v_requester.kind <> 'external_contact';

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = v_exp.handoff_id;

  if not found then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', c.id,
    'kind', c.kind,
    'slug', ch.slug,
    'name', ch.name
  )
    into v_return_conv_json
    from public.conversations c
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
   where c.workspace_id = v_workspace_id
     and c.id = v_handoff.conversation_id;

  select pg_catalog.jsonb_build_object(
    'id', v_handoff.id,
    'workspaceId', v_handoff.workspace_id,
    'conversationId', v_handoff.conversation_id,
    'requestId', v_handoff.request_id,
    'senderParticipantId', v_handoff.sender_participant_id,
    'senderDisplayName', sp.display_name,
    'recipientParticipantId', v_handoff.recipient_participant_id,
    'recipientDisplayName', rp.display_name,
    'status', v_handoff.status,
    'title', v_handoff.title,
    'objective', v_handoff.objective,
    'summary', v_handoff.summary,
    'expectedResult', v_handoff.expected_result,
    'decisions', v_handoff.decisions,
    'constraints', v_handoff.constraints,
    'openQuestions', v_handoff.open_questions,
    'citations', v_handoff.citations,
    'resultSummary', v_handoff.result_summary,
    'originMessageId', v_handoff.origin_message_id,
    'latestMessageId', v_handoff.latest_message_id,
    'closedAt', case when v_handoff.closed_at is null then null else pg_catalog.to_char(v_handoff.closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'createdAt', pg_catalog.to_char(v_handoff.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', pg_catalog.to_char(v_handoff.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
    into v_handoff_json
    from public.participants sp
    join public.participants rp
      on rp.workspace_id = v_workspace_id
     and rp.id = v_handoff.recipient_participant_id
   where sp.workspace_id = v_workspace_id
     and sp.id = v_handoff.sender_participant_id;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', ht.id,
        'actorParticipantId', ht.actor_participant_id,
        'actorDisplayName', ap.display_name,
        'viaAdmin', ht.via_admin,
        'action', ht.action,
        'fromStatus', ht.from_status,
        'toStatus', ht.to_status,
        'note', ht.note,
        'messageId', ht.message_id,
        'createdAt', pg_catalog.to_char(ht.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      order by ht.created_at asc, ht.id asc
    ),
    '[]'::jsonb
  )
    into v_transitions_json
    from public.handoff_transitions ht
    left join public.participants ap
      on ap.workspace_id = ht.workspace_id
     and ap.id = ht.actor_participant_id
   where ht.workspace_id = v_workspace_id
     and ht.handoff_id = v_handoff.id;

  for v_item in
    select *
      from public.handoff_items hi
     where hi.workspace_id = v_workspace_id
       and hi.handoff_id = v_handoff.id
     order by hi.position asc
  loop
    select exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_item.source_conversation_id
         and cm.participant_id = v_exp.requested_by_participant_id
         and cm.revoked_at is null
    ) into v_is_source_member;

    if v_item.item_kind = 'message' then
      if not v_is_source_member or not v_can_read_messages
         or (v_requester.kind = 'external_contact' and not private.is_message_in_member_window(
           v_workspace_id, v_item.source_conversation_id, v_requester.id, v_item.message_id)) then
        v_item_entry := pg_catalog.jsonb_build_object(
          'itemId', v_item.id,
          'position', v_item.position,
          'itemKind', 'message',
          'redacted', true,
          'reason', 'access_lost'
        );
      else
        select
          m.id,
          m.sequence,
          m.sender_participant_id,
          sp.display_name as sender_display_name,
          m.posted_at,
          m.blocks,
          m.deleted_at
          into v_msg
          from public.messages m
          left join public.participants sp
            on sp.workspace_id = m.workspace_id
           and sp.id = m.sender_participant_id
         where m.workspace_id = v_workspace_id
           and m.conversation_id = v_item.source_conversation_id
           and m.id = v_item.message_id;

        if not found or v_msg.deleted_at is not null then
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'message',
            'sourceConversationId', v_item.source_conversation_id,
            'messageId', v_item.message_id,
            'redacted', true,
            'reason', 'deleted'
          );
        else
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'message',
            'sourceConversationId', v_item.source_conversation_id,
            'messageId', v_msg.id,
            'sequence', v_msg.sequence::text,
            'senderParticipantId', v_msg.sender_participant_id,
            'senderDisplayName', v_msg.sender_display_name,
            'postedAt', pg_catalog.to_char(v_msg.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'blocks', v_msg.blocks,
            'note', v_item.note,
            'redacted', false
          );
        end if;
      end if;
    else
      if not v_is_source_member or not v_can_read_artefacts
         or (v_requester.kind = 'external_contact' and not private.is_artefact_in_member_window(
           v_workspace_id, v_item.source_conversation_id, v_requester.id, v_item.artefact_id)) then
        v_item_entry := pg_catalog.jsonb_build_object(
          'itemId', v_item.id,
          'position', v_item.position,
          'itemKind', 'artefact_version',
          'redacted', true,
          'reason', 'access_lost'
        );
      else
        select *
          into v_av
          from private.load_artefact_version_for_handoff_export_in_tx(v_item.artefact_version_id);

        if not found
           or v_av.artefact_revoked_at is not null
           or v_av.version_revoked_at is not null then
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'artefact_version',
            'sourceConversationId', v_item.source_conversation_id,
            'artefactId', v_item.artefact_id,
            'artefactVersionId', v_item.artefact_version_id,
            'redacted', true,
            'reason', 'revoked'
          );
        elsif v_av.scan_status <> 'clean' or v_av.storage_deleted_at is not null then
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'artefact_version',
            'sourceConversationId', v_item.source_conversation_id,
            'artefactId', v_item.artefact_id,
            'artefactVersionId', v_item.artefact_version_id,
            'redacted', true,
            'reason', 'quarantined'
          );
        else
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'artefact_version',
            'sourceConversationId', v_item.source_conversation_id,
            'artefactId', v_av.artefact_id,
            'artefactVersionId', v_av.version_id,
            'versionNumber', v_av.version_number,
            'title', v_av.title,
            'filename', v_av.filename,
            'declaredMimeType', v_av.declared_mime_type,
            'detectedMimeType', v_av.detected_mime_type,
            'sizeBytes', v_av.size_bytes,
            'sha256', v_av.sha256,
            'storageBucket', v_av.storage_bucket,
            'storageObjectKey', v_av.storage_object_key,
            'note', v_item.note,
            'redacted', false
          );
        end if;
      end if;
    end if;

    v_items_json := v_items_json || pg_catalog.jsonb_build_array(v_item_entry);
  end loop;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'memoryItemId', hm.id,
        'position', hm.position,
        'memoryId', hm.memory_id,
        'memoryScope', hm.memory_scope,
        'memoryAnchorId', hm.memory_anchor_id,
        'pinnedVersion', hm.pinned_version,
        'note', hm.note
      )
      order by hm.position asc
    ),
    '[]'::jsonb
  )
    into v_pins
    from public.handoff_memories hm
   where hm.workspace_id = v_workspace_id
     and hm.handoff_id = v_handoff.id;

  if pg_catalog.jsonb_array_length(v_pins) > 0 then
    v_memories_json := private.load_pinned_memories_in_tx(
      v_pins,
      v_exp.requested_by_participant_id,
      v_can_read_memories
    );
  end if;

  return query
    select
      'ok'::text,
      v_handoff_json,
      v_items_json,
      v_transitions_json,
      v_return_conv_json,
      v_memories_json;
end;
$$;

create or replace function private.complete_handoff_export_in_tx(
  p_handoff_export_id uuid,
  p_lease_token uuid,
  p_result_status text,
  p_artefact_id uuid,
  p_version_id uuid,
  p_title text,
  p_filename text,
  p_manifest_sha256 text,
  p_archive_sha256 text,
  p_archive_size_bytes bigint,
  p_redacted_item_count integer,
  p_error_reason text,
  p_retry_delay_seconds integer,
  p_used_messages_read boolean default false,
  p_used_artefacts_read boolean default false,
  p_used_source_conversation_ids uuid[] default null,
  p_visible_memory_item_ids uuid[] default null
)
returns table (
  outcome text,
  status text,
  attempt integer,
  artefact_id uuid,
  artefact_version_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_export_id uuid := private.current_handoff_export_id();
  v_peek record;
  v_exp public.handoff_exports%rowtype;
  v_auth record;
  v_auth2 record;
  v_requester record;
  v_contact_scopes text[] := null;
  v_live_can_read_messages boolean := false;
  v_live_can_read_artefacts boolean := false;
  v_live_can_read_memories boolean := false;
  v_check_source_conv_ids uuid[] := '{}'::uuid[];
  v_pin_ids uuid[] := '{}'::uuid[];
  v_pin_conv_ids uuid[] := '{}'::uuid[];
  v_pin_count integer := 0;
  v_worker_visible_ids uuid[] := '{}'::uuid[];
  v_visible_ids uuid[] := '{}'::uuid[];
  v_all_conv_ids uuid[] := '{}'::uuid[];
  v_cid uuid;
  v_title text := case when p_title is null then null else pg_catalog.btrim(p_title, E' \t\r\n') end;
  v_filename text := case when p_filename is null then null else pg_catalog.btrim(p_filename, E' \t\r\n') end;
  v_manifest_sha text := case when p_manifest_sha256 is null then null else pg_catalog.lower(pg_catalog.btrim(p_manifest_sha256, E' \t\r\n')) end;
  v_archive_sha text := case when p_archive_sha256 is null then null else pg_catalog.lower(pg_catalog.btrim(p_archive_sha256, E' \t\r\n')) end;
  v_error text := case when p_error_reason is null then null else pg_catalog.btrim(p_error_reason, E' \t\r\n') end;
  v_delay integer := coalesce(p_retry_delay_seconds, 15);
  v_redacted integer := coalesce(p_redacted_item_count, 0);
  v_now timestamptz;
  v_pub record;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_export_id is null
     or p_handoff_export_id is null
     or v_bound_export_id is distinct from p_handoff_export_id
     or p_lease_token is null
     or p_result_status is null
     or p_result_status not in ('ready', 'failed', 'retry')
     or v_redacted < 0
     or v_delay < 1
     or v_delay > 3600
     or (v_error is not null and (pg_catalog.char_length(v_error) < 1 or pg_catalog.char_length(v_error) > 500))
     or (
       p_used_source_conversation_ids is not null
       and (
         coalesce(pg_catalog.array_length(p_used_source_conversation_ids, 1), 0) > 51
         or exists (
           select 1
             from pg_catalog.unnest(p_used_source_conversation_ids) as cid
            where cid is null
         )
       )
     )
     or (
       p_visible_memory_item_ids is not null
       and (
         coalesce(pg_catalog.array_length(p_visible_memory_item_ids, 1), 0) > 20
         or exists (
           select 1
             from pg_catalog.unnest(p_visible_memory_item_ids) as vid
            where vid is null
         )
       )
     ) then
    return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  if p_result_status = 'ready' then
    if p_used_source_conversation_ids is null
       or p_artefact_id is null
       or p_version_id is null
       or v_title is null
       or pg_catalog.char_length(v_title) < 1
       or pg_catalog.char_length(v_title) > 200
       or v_filename is null
       or pg_catalog.char_length(v_filename) < 1
       or pg_catalog.char_length(v_filename) > 255
       or v_manifest_sha is null
       or v_manifest_sha !~ '^[0-9a-f]{64}$'
       or v_archive_sha is null
       or v_archive_sha !~ '^[0-9a-f]{64}$'
       or p_archive_size_bytes is null
       or p_archive_size_bytes < 1
       or p_archive_size_bytes > 104857600 then
      return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
      return;
    end if;

    if p_visible_memory_item_ids is not null then
      select coalesce(pg_catalog.array_agg(d.vid order by d.vid::text asc), '{}'::uuid[])
        into v_worker_visible_ids
        from (
          select distinct vid
            from pg_catalog.unnest(p_visible_memory_item_ids) as vid
           where vid is not null
        ) as d;

      if pg_catalog.cardinality(v_worker_visible_ids) <> coalesce(pg_catalog.array_length(p_visible_memory_item_ids, 1), 0) then
        return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
        return;
      end if;
    end if;
  elsif v_error is null then
    return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  select
    he.conversation_id,
    he.handoff_id,
    he.requested_by_participant_id,
    he.requested_by_credential_id,
    he.requested_by_connection_id
    into v_peek
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.id = p_handoff_export_id;

  if not found then
    return query select 'not_found'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  if p_result_status = 'ready' then
    select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
      into v_check_source_conv_ids
      from pg_catalog.unnest(p_used_source_conversation_ids) as cid;

    select
      coalesce(pg_catalog.array_agg(hm.id order by hm.id::text asc), '{}'::uuid[]),
      coalesce(
        pg_catalog.array_agg(distinct hm.memory_anchor_id)
          filter (where hm.memory_scope = 'conversation'),
        '{}'::uuid[]
      )
      into v_pin_ids, v_pin_conv_ids
      from public.handoff_memories hm
     where hm.workspace_id = v_workspace_id
       and hm.handoff_id = v_peek.handoff_id;

    v_pin_count := coalesce(pg_catalog.array_length(v_pin_ids, 1), 0);

    if v_pin_count = 0 then
      if pg_catalog.cardinality(v_worker_visible_ids) > 0 then
        return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
        return;
      end if;
    elsif p_visible_memory_item_ids is not null then
      if exists (
        select 1
          from pg_catalog.unnest(v_worker_visible_ids) as wid
         where not (wid = any(v_pin_ids))
      ) then
        return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
        return;
      end if;
    end if;
  end if;

  select pg_catalog.array_agg(d.cid order by d.cid::text asc)
    into v_all_conv_ids
    from (
      select distinct cid
        from pg_catalog.unnest(array[v_peek.conversation_id] || v_check_source_conv_ids || v_pin_conv_ids) as cid
    ) as d;

  select *
    into v_auth
    from private.check_handoff_export_requester_auth_in_tx(
      v_workspace_id,
      v_peek.requested_by_participant_id,
      v_peek.requested_by_credential_id,
      v_peek.requested_by_connection_id,
      true
    );

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and ct.participant_id = v_peek.requested_by_participant_id
   order by ct.id::text asc
   for share;

  select p.id, p.kind, p.revoked_at
    into v_requester
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_peek.requested_by_participant_id
   for share;

  foreach v_cid in array v_all_conv_ids
  loop
    perform 1
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = v_cid
     for share;
  end loop;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_all_conv_ids)
     and cm.participant_id = v_peek.requested_by_participant_id
   order by cm.conversation_id::text asc, cm.participant_id::text asc
   for share;

  perform 1
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_peek.conversation_id
     and h.id = v_peek.handoff_id
   for share;

  select *
    into v_exp
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.id = p_handoff_export_id
   for no key update of he;

  if not found then
    return query select 'not_found'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  if v_exp.status <> 'exporting' or v_exp.lease_token is distinct from p_lease_token then
    return query select 'stale_lease'::text, v_exp.status, v_exp.attempt, v_exp.artefact_id, v_exp.artefact_version_id;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_result_status = 'ready' then
    select *
      into v_auth2
      from private.check_handoff_export_requester_auth_in_tx(
        v_workspace_id,
        v_exp.requested_by_participant_id,
        v_exp.requested_by_credential_id,
        v_exp.requested_by_connection_id,
        false
      );

    if not coalesce(v_auth2.is_active, false)
       or not coalesce(v_auth2.can_read_handoffs, false)
       or v_requester.id is null
       or v_requester.revoked_at is not null then
      update public.handoff_exports he
         set status = 'failed',
             error_reason = 'requester_access_lost',
             lease_token = null,
             lease_expires_at = null,
             completed_at = v_now,
             updated_at = v_now
       where he.workspace_id = v_workspace_id
         and he.id = v_exp.id;

      return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
      return;
    end if;

    if v_requester.kind = 'external_contact' then
      select ct.scopes
        into v_contact_scopes
        from public.contacts ct
       where ct.workspace_id = v_workspace_id
         and ct.participant_id = v_requester.id
         and ct.status = 'active' and ct.revoked_at is null
       limit 1;

      if not found or not ('handoffs:read' = any(v_contact_scopes)) then
        update public.handoff_exports he
           set status = 'failed',
               error_reason = 'requester_access_lost',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id;

        return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;
    end if;

    v_live_can_read_messages := v_exp.requester_can_read_messages
      and coalesce(v_auth2.can_read_messages, false)
      and (v_contact_scopes is null or 'messages:read' = any(v_contact_scopes));
    v_live_can_read_artefacts := v_exp.requester_can_read_artefacts
      and coalesce(v_auth2.can_read_artefacts, false)
      and (v_contact_scopes is null or 'artefacts:read' = any(v_contact_scopes));
    v_live_can_read_memories := v_exp.requester_can_read_memories
      and coalesce(v_auth2.can_read_memories, false)
      and v_requester.kind <> 'external_contact'
      and v_requester.revoked_at is null;

    if (coalesce(p_used_messages_read, false) and not v_live_can_read_messages)
       or (coalesce(p_used_artefacts_read, false) and not v_live_can_read_artefacts) then
      update public.handoff_exports he
         set status = 'failed',
             error_reason = 'requester_access_lost',
             lease_token = null,
             lease_expires_at = null,
             completed_at = v_now,
             updated_at = v_now
       where he.workspace_id = v_workspace_id
         and he.id = v_exp.id;

      return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
      return;
    end if;

    if not exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_exp.conversation_id
         and cm.participant_id = v_exp.requested_by_participant_id
         and cm.revoked_at is null
    ) then
      update public.handoff_exports he
         set status = 'failed',
             error_reason = 'requester_access_lost',
             lease_token = null,
             lease_expires_at = null,
             completed_at = v_now,
             updated_at = v_now
       where he.workspace_id = v_workspace_id
         and he.id = v_exp.id;

      return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
      return;
    end if;

    foreach v_cid in array v_check_source_conv_ids
    loop
      if not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = v_exp.requested_by_participant_id
           and cm.revoked_at is null
      ) then
        update public.handoff_exports he
           set status = 'failed',
               error_reason = 'requester_access_lost',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id;

        return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;
    end loop;

    if v_pin_count > 0 then
      if p_visible_memory_item_ids is null then
        if v_exp.attempt < 5 then
          update public.handoff_exports he
             set status = 'pending',
                 error_reason = 'memory_pins_need_current_worker',
                 lease_token = null,
                 lease_expires_at = null,
                 next_attempt_at = v_now + pg_catalog.make_interval(secs => v_delay),
                 updated_at = v_now
           where he.workspace_id = v_workspace_id
             and he.id = v_exp.id
          returning * into v_exp;

          return query select 'requeued'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
          return;
        end if;

        update public.handoff_exports he
           set status = 'failed',
               error_reason = 'memory_pins_need_current_worker',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id
        returning * into v_exp;

        return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;

      if v_live_can_read_memories then
        select coalesce(pg_catalog.array_agg(hm.id order by hm.id::text asc), '{}'::uuid[])
          into v_visible_ids
          from public.handoff_memories hm
         where hm.workspace_id = v_workspace_id
           and hm.handoff_id = v_exp.handoff_id
           and (
             hm.memory_scope = 'workspace'
             or (
               hm.memory_scope = 'conversation'
               and exists (
                 select 1
                   from public.conversation_members cm
                  where cm.workspace_id = v_workspace_id
                    and cm.conversation_id = hm.memory_anchor_id
                    and cm.participant_id = v_exp.requested_by_participant_id
                    and cm.revoked_at is null
               )
             )
           );
      else
        v_visible_ids := '{}'::uuid[];
      end if;

      if exists (
        select 1
          from pg_catalog.unnest(v_worker_visible_ids) as wid
         where not (wid = any(v_visible_ids))
      ) then
        update public.handoff_exports he
           set status = 'failed',
               error_reason = 'requester_access_lost',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id;

        return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;

      if exists (
        select 1
          from pg_catalog.unnest(v_visible_ids) as vid
         where not (vid = any(v_worker_visible_ids))
      ) then
        if v_exp.attempt < 5 then
          update public.handoff_exports he
             set status = 'pending',
                 error_reason = 'memory_visibility_changed',
                 lease_token = null,
                 lease_expires_at = null,
                 next_attempt_at = v_now + pg_catalog.make_interval(secs => v_delay),
                 updated_at = v_now
           where he.workspace_id = v_workspace_id
             and he.id = v_exp.id
          returning * into v_exp;

          return query select 'requeued'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
          return;
        end if;

        update public.handoff_exports he
           set status = 'failed',
               error_reason = 'memory_visibility_changed',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id
        returning * into v_exp;

        return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;
    end if;

    select *
      into v_pub
      from private.publish_artefact_core_in_tx(
        v_exp.conversation_id,
        p_artefact_id,
        p_version_id,
        v_exp.requested_by_participant_id,
        v_exp.requested_by_participant_id,
        v_title,
        'Portable Handoff ZIP export (' || v_exp.handoff_id::text || ')',
        v_filename,
        'application/zip',
        'application/zip',
        p_archive_size_bytes,
        v_archive_sha,
        'handoff-export:' || v_exp.id::text || ':a' || v_exp.attempt::text,
        v_archive_sha
      );

    update public.handoff_exports he
       set status = 'ready',
           artefact_id = v_pub.artefact_id,
           artefact_version_id = v_pub.version_id,
           manifest_sha256 = v_manifest_sha,
           archive_sha256 = v_archive_sha,
           archive_size_bytes = p_archive_size_bytes,
           redacted_item_count = v_redacted,
           error_reason = null,
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id
    returning * into v_exp;

    return query select 'committed'::text, v_exp.status, v_exp.attempt, v_exp.artefact_id, v_exp.artefact_version_id;
    return;
  end if;

  if p_result_status = 'retry' and v_exp.attempt < 5 then
    update public.handoff_exports he
       set status = 'pending',
           error_reason = v_error,
           lease_token = null,
           lease_expires_at = null,
           next_attempt_at = v_now + pg_catalog.make_interval(secs => v_delay),
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id
    returning * into v_exp;

    return query select 'requeued'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
    return;
  end if;

  update public.handoff_exports he
     set status = 'failed',
         error_reason = v_error,
         lease_token = null,
         lease_expires_at = null,
         completed_at = v_now,
         updated_at = v_now
   where he.workspace_id = v_workspace_id
     and he.id = v_exp.id
  returning * into v_exp;

  return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
end;
$$;

create or replace function private.publish_artefact_version_in_tx(
  p_artefact_id uuid,
  p_version_id uuid,
  p_is_new_artefact boolean,
  p_conversation_id uuid,
  p_request_id uuid,
  p_source_message_id uuid,
  p_title text,
  p_description text,
  p_filename text,
  p_declared_mime_type text,
  p_detected_mime_type text,
  p_size_bytes bigint,
  p_sha256 text,
  p_idempotency_key text
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  conversation_id uuid,
  request_id uuid,
  source_message_id uuid,
  title text,
  description text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  scan_status text,
  scan_verdict text,
  scanned_at timestamptz,
  created_by_participant_id uuid,
  uploaded_by_participant_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  artefact_latest_version_number integer,
  artefact_revoked_at timestamptz,
  artefact_revoked_by_participant_id uuid,
  artefact_revoke_reason text,
  artefact_created_at timestamptz,
  artefact_updated_at timestamptz,
  scan_engine text,
  version_revoked_at timestamptz,
  version_revoked_by_participant_id uuid,
  version_revoke_reason text,
  replayed boolean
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
  v_description text;
  v_filename text;
  v_declared_mime text;
  v_detected_mime text;
  v_sha256 text;
  v_payload_hash text;
  v_dm_pair_key text := null;
  v_dm_peer_id uuid := null;
  v_lock_participant_ids uuid[];
  v_caller_active boolean := false;
  v_conv record;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_existing public.artefact_versions%rowtype;
  v_next_version integer;
  v_now timestamptz;
  v_object_key text;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_artefact_id is null
     or p_version_id is null
     or p_is_new_artefact is null
     or p_conversation_id is null
     or p_filename is null
     or p_declared_mime_type is null
     or p_detected_mime_type is null
     or p_size_bytes is null
     or p_sha256 is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  if p_is_new_artefact then
    if p_title is null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
    v_title := pg_catalog.btrim(p_title, E' \t\r\n');
    v_description := case when p_description is null then null else pg_catalog.btrim(p_description, E' \t\r\n') end;
    if pg_catalog.char_length(v_title) < 1
       or pg_catalog.char_length(v_title) > 200
       or (v_description is not null and (pg_catalog.char_length(v_description) < 1 or pg_catalog.char_length(v_description) > 2000)) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  else
    if p_title is not null or p_description is not null or p_request_id is not null or p_source_message_id is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
    v_title := null;
    v_description := null;
  end if;

  v_filename := pg_catalog.btrim(p_filename, E' \t\r\n');
  v_declared_mime := pg_catalog.lower(pg_catalog.btrim(p_declared_mime_type, E' \t\r\n'));
  v_detected_mime := pg_catalog.lower(pg_catalog.btrim(p_detected_mime_type, E' \t\r\n'));
  v_sha256 := pg_catalog.lower(pg_catalog.btrim(p_sha256, E' \t\r\n'));

  if pg_catalog.char_length(v_filename) < 1
     or pg_catalog.char_length(v_filename) > 255
     or pg_catalog.char_length(v_declared_mime) < 1
     or pg_catalog.char_length(v_declared_mime) > 128
     or pg_catalog.char_length(v_detected_mime) < 1
     or pg_catalog.char_length(v_detected_mime) > 128
     or p_size_bytes < 1
     or p_size_bytes > 104857600
     or v_sha256 !~ '^[0-9a-f]{64}$'
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'artefactId', case when p_is_new_artefact then null else p_artefact_id end,
          'requestId', p_request_id,
          'sourceMessageId', p_source_message_id,
          'title', v_title,
          'description', v_description,
          'filename', v_filename,
          'declaredMimeType', v_declared_mime,
          'detectedMimeType', v_detected_mime,
          'sizeBytes', p_size_bytes,
          'sha256', v_sha256
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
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
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if not private.has_scope('artefacts:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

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
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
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
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  select *
    into v_existing
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.conversation_id = p_conversation_id
     and av.uploaded_by_participant_id = v_caller_id
     and av.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;

    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = v_existing.artefact_id;

    return query
      select
        'ok'::text,
        v_art.id,
        v_existing.id,
        v_existing.version_number,
        v_art.conversation_id,
        v_art.request_id,
        v_art.source_message_id,
        v_art.title,
        v_art.description,
        v_existing.filename,
        v_existing.declared_mime_type,
        v_existing.detected_mime_type,
        v_existing.size_bytes,
        v_existing.sha256,
        v_existing.scan_status,
        v_existing.scan_verdict,
        v_existing.scanned_at,
        v_art.created_by_participant_id,
        v_existing.uploaded_by_participant_id,
        v_existing.created_at,
        v_existing.updated_at,
        v_art.latest_version_number,
        v_art.revoked_at,
        v_art.revoked_by_participant_id,
        v_art.revoke_reason,
        v_art.created_at,
        v_art.updated_at,
        v_existing.scan_engine,
        v_existing.revoked_at,
        v_existing.revoked_by_participant_id,
        v_existing.revoke_reason,
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
       )
       or not exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = p_conversation_id
            and cm.participant_id = v_dm_peer_id
            and cm.revoked_at is null
       ) then
      return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if p_request_id is not null then
    perform 1
      from public.requests r
     where r.workspace_id = v_workspace_id
       and r.conversation_id = p_conversation_id
       and r.id = p_request_id
       and (private.current_principal_kind() is distinct from 'external-contact' or exists (
         select 1 from public.messages origin where origin.workspace_id = r.workspace_id
           and origin.conversation_id = r.conversation_id and origin.kind = 'request' and origin.request_id = r.id
           and private.is_message_visible_to_principal(r.workspace_id, r.conversation_id, origin.id)))
     for share;

    if not found then
      return query select 'request_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if not p_is_new_artefact then
    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.conversation_id = p_conversation_id
       and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id))
       and a.restricted_to_participant_id is null
     for no key update;

    if not found then
      return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;

    if v_art.revoked_at is not null then
      return query select 'artefact_revoked'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if p_source_message_id is not null then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_source_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id))
       and m.deleted_at is null
     for share;

    if not found then
      return query select 'message_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_is_new_artefact then
    v_next_version := 1;
    insert into public.artefacts (
      id,
      workspace_id,
      conversation_id,
      request_id,
      source_message_id,
      created_by_participant_id,
      title,
      description,
      latest_version_number,
      created_at,
      updated_at
    ) values (
      p_artefact_id,
      v_workspace_id,
      p_conversation_id,
      p_request_id,
      p_source_message_id,
      v_caller_id,
      v_title,
      v_description,
      1,
      v_now,
      v_now
    )
    returning * into v_art;
  else
    v_next_version := v_art.latest_version_number + 1;
    update public.artefacts a
       set latest_version_number = v_next_version,
           updated_at = v_now
     where a.workspace_id = v_workspace_id
       and a.id = v_art.id
    returning * into v_art;
  end if;

  v_object_key := v_workspace_id::text || '/' || v_art.id::text || '/' || p_version_id::text;

  insert into public.artefact_versions (
    id,
    workspace_id,
    conversation_id,
    artefact_id,
    version_number,
    uploaded_by_participant_id,
    filename,
    declared_mime_type,
    detected_mime_type,
    size_bytes,
    sha256,
    storage_bucket,
    storage_object_key,
    scan_status,
    scan_attempt,
    next_scan_at,
    idempotency_key,
    payload_hash,
    created_at,
    updated_at
  ) values (
    p_version_id,
    v_workspace_id,
    p_conversation_id,
    v_art.id,
    v_next_version,
    v_caller_id,
    v_filename,
    v_declared_mime,
    v_detected_mime,
    p_size_bytes,
    v_sha256,
    'artefacts',
    v_object_key,
    'pending',
    0,
    v_now,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_now
  )
  returning * into v_ver;

  return query
    select
      'ok'::text,
      v_art.id,
      v_ver.id,
      v_ver.version_number,
      v_art.conversation_id,
      v_art.request_id,
      v_art.source_message_id,
      v_art.title,
      v_art.description,
      v_ver.filename,
      v_ver.declared_mime_type,
      v_ver.detected_mime_type,
      v_ver.size_bytes,
      v_ver.sha256,
      v_ver.scan_status,
      v_ver.scan_verdict,
      v_ver.scanned_at,
      v_art.created_by_participant_id,
      v_ver.uploaded_by_participant_id,
      v_ver.created_at,
      v_ver.updated_at,
      v_art.latest_version_number,
      v_art.revoked_at,
      v_art.revoked_by_participant_id,
      v_art.revoke_reason,
      v_art.created_at,
      v_art.updated_at,
      v_ver.scan_engine,
      v_ver.revoked_at,
      v_ver.revoked_by_participant_id,
      v_ver.revoke_reason,
      false;
end;
$$;

create or replace function private.resolve_artefact_download_in_tx(
  p_artefact_id uuid,
  p_version_number integer,
  p_record_audit boolean
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  storage_bucket text,
  storage_object_key text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text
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
  v_conversation_id uuid;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_target_version integer;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_artefact_id is null
     or (p_version_number is not null and p_version_number < 1) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;
  end if;

  if not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  select a.conversation_id
    into v_conversation_id
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id));

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conversation_id
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  select *
    into v_art
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.conversation_id = v_conversation_id
     and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id))
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_art.restricted_to_participant_id is not null
     and v_art.restricted_to_participant_id <> v_caller_id then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  v_target_version := coalesce(p_version_number, v_art.latest_version_number);

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.artefact_id = v_art.id
     and av.version_number = v_target_version
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_art.revoked_at is not null or v_ver.revoked_at is not null then
    return query select 'artefact_revoked'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_ver.scan_status in ('pending', 'scanning') then
    return query select 'artefact_not_ready'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_ver.scan_status = 'quarantined' or v_ver.storage_deleted_at is not null then
    return query select 'artefact_quarantined'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_ver.scan_status = 'scan_failed' then
    return query select 'artefact_scan_failed'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if coalesce(p_record_audit, true) then
    perform private.record_artefact_download_audit(
      v_workspace_id,
      v_caller_id,
      v_art.id,
      v_ver.id,
      v_ver.version_number,
      v_ver.sha256
    );
  end if;

  return query
    select
      'ok'::text,
      v_art.id,
      v_ver.id,
      v_ver.version_number,
      v_ver.storage_bucket,
      v_ver.storage_object_key,
      v_ver.filename,
      v_ver.declared_mime_type,
      v_ver.detected_mime_type,
      v_ver.size_bytes,
      v_ver.sha256;
end;
$$;

create or replace function private.revoke_artefact_in_tx(
  p_artefact_id uuid,
  p_version_number integer,
  p_reason text
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  revoked_at timestamptz,
  replayed boolean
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
  v_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason, E' \t\r\n') end;
  v_conversation_id uuid;
  v_is_admin boolean := false;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_now timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_artefact_id is null
     or (p_version_number is not null and p_version_number < 1)
     or (v_reason is not null and (pg_catalog.char_length(v_reason) < 1 or pg_catalog.char_length(v_reason) > 500)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('artefacts:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  v_is_admin := private.is_workspace_admin();

  select a.conversation_id
    into v_conversation_id
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id));

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conversation_id
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  select *
    into v_art
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.conversation_id = v_conversation_id
     and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id))
   for no key update;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_art.restricted_to_participant_id is not null
     and v_art.restricted_to_participant_id <> v_caller_id then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if p_version_number is null then
    if v_caller_id <> v_art.created_by_participant_id and not v_is_admin then
      return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;

    if v_art.revoked_at is not null then
      return query select 'ok'::text, v_art.id, null::uuid, null::integer, v_art.revoked_at, true;
      return;
    end if;

    v_now := pg_catalog.clock_timestamp();
    update public.artefacts a
       set revoked_at = v_now,
           revoked_by_participant_id = v_caller_id,
           revoke_reason = v_reason,
           updated_at = v_now
     where a.workspace_id = v_workspace_id
       and a.id = v_art.id
    returning * into v_art;

    return query select 'ok'::text, v_art.id, null::uuid, null::integer, v_art.revoked_at, false;
    return;
  end if;

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.artefact_id = v_art.id
     and av.version_number = p_version_number
   for no key update;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_caller_id <> v_ver.uploaded_by_participant_id
     and v_caller_id <> v_art.created_by_participant_id
     and not v_is_admin then
    return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_ver.revoked_at is not null then
    return query select 'ok'::text, v_art.id, v_ver.id, v_ver.version_number, v_ver.revoked_at, true;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  update public.artefact_versions av
     set revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = v_reason,
         updated_at = v_now
   where av.workspace_id = v_workspace_id
     and av.id = v_ver.id
  returning * into v_ver;

  return query select 'ok'::text, v_art.id, v_ver.id, v_ver.version_number, v_ver.revoked_at, false;
end;
$$;

create or replace function private.ask_knowledge_in_tx(
  p_conversation_id uuid,
  p_recipient_participant_id uuid,
  p_question text,
  p_purpose text,
  p_domains text[],
  p_sources_requested boolean,
  p_follow_up_allowed boolean,
  p_persistence_preference text,
  p_expires_in_seconds integer,
  p_idempotency_key text
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  origin_message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  status text,
  correlation_id uuid,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  terminal_at timestamptz,
  replayed boolean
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
  v_question text;
  v_purpose text;
  v_raw_domains text[] := coalesce(p_domains, '{}'::text[]);
  v_domains text[] := '{}'::text[];
  v_tag text;
  v_sources_requested boolean := coalesce(p_sources_requested, false);
  v_follow_up_allowed boolean := coalesce(p_follow_up_allowed, true);
  v_persistence text := coalesce(p_persistence_preference, 'thread');
  v_expires_in_seconds integer := coalesce(p_expires_in_seconds, 86400);
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_conv record;
  v_existing public.knowledge_requests%rowtype;
  v_kreq_id uuid;
  v_now timestamptz;
  v_expires_at timestamptz;
  v_msg_blocks jsonb;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_recipient_participant_id is null
     or p_question is null
     or p_purpose is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_question := pg_catalog.btrim(p_question, E' \t\r\n');
  v_purpose := pg_catalog.btrim(p_purpose, E' \t\r\n');

  if pg_catalog.char_length(v_question) < 1
     or pg_catalog.char_length(v_question) > 4000
     or pg_catalog.char_length(v_purpose) < 1
     or pg_catalog.char_length(v_purpose) > 1000
     or v_persistence not in ('none', 'thread', 'personal', 'shared')
     or v_expires_in_seconds < 60
     or v_expires_in_seconds > 604800
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or pg_catalog.array_position(v_raw_domains, null::text) is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_raw_domains, 1), 0) > 0 then
    foreach v_tag in array v_raw_domains
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
        return;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(v_raw_domains) as raw_c
      ) norm;

    if pg_catalog.cardinality(v_domains) > 8 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'recipientParticipantId', p_recipient_participant_id,
          'question', v_question,
          'purpose', v_purpose,
          'domains', v_domains,
          'sourcesRequested', v_sources_requested,
          'followUpAllowed', v_follow_up_allowed,
          'persistencePreference', v_persistence,
          'expiresInSeconds', v_expires_in_seconds
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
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
      array[v_caller_id, p_recipient_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;


  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null

  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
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
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_existing
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.conversation_id = p_conversation_id
     and kr.requester_participant_id = v_caller_id
     and kr.create_idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.create_payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.origin_message_id,
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_existing.conversation_id
             and m.id = v_existing.origin_message_id
        ),
        null::uuid,
        0,
        v_existing.status,
        v_existing.correlation_id,
        v_existing.expires_at,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.terminal_at,
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_recipient_participant_id = v_caller_id
     or not exists (
       select 1
         from public.participants p
         join public.conversation_members cm
           on cm.workspace_id = p.workspace_id
          and cm.participant_id = p.id
        where p.workspace_id = v_workspace_id
          and p.id = p_recipient_participant_id
          and p.revoked_at is null
          and (p.kind <> 'external_contact' or exists (
            select 1 from public.contacts ct where ct.workspace_id = p.workspace_id
              and ct.participant_id = p.id and ct.status = 'active' and 'knowledge:write' = any(ct.scopes)
              and cm.history_floor_sequence <= (select c.last_sequence from public.conversations c
                where c.workspace_id = cm.workspace_id and c.id = cm.conversation_id)))
          and cm.conversation_id = p_conversation_id
          and cm.revoked_at is null
     ) then
    return query select 'invalid_recipient'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id <> p_recipient_participant_id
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  v_kreq_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();
  v_expires_at := v_now + pg_catalog.make_interval(secs => v_expires_in_seconds);

  insert into public.knowledge_requests (
    id,
    workspace_id,
    conversation_id,
    requester_participant_id,
    recipient_participant_id,
    question,
    purpose,
    domains,
    sources_requested,
    follow_up_allowed,
    persistence_preference,
    status,
    expiry_trigger,
    origin_message_id,
    correlation_id,
    expires_at,
    created_at,
    updated_at,
    terminal_at,
    create_idempotency_key,
    create_payload_hash
  ) values (
    v_kreq_id,
    v_workspace_id,
    p_conversation_id,
    v_caller_id,
    p_recipient_participant_id,
    v_question,
    v_purpose,
    v_domains,
    v_sources_requested,
    v_follow_up_allowed,
    v_persistence,
    'open',
    null,
    null,
    v_kreq_id,
    v_expires_at,
    v_now,
    v_now,
    null,
    p_idempotency_key,
    v_payload_hash
  );

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', pg_catalog.left('Knowledge request: ' || v_question, 16000)
    ),
    pg_catalog.jsonb_build_object(
      'type', 'knowledge_ref',
      'knowledgeRequestId', v_kreq_id::text,
      'action', 'ask',
      'status', 'open',
      'outcome', null
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:ask:' || v_kreq_id::text,
      v_payload_hash,
      v_msg_blocks,
      'knowledge_request',
      null,
      null,
      v_kreq_id,
      null,
      null,
      false,
      array[p_recipient_participant_id],
      v_kreq_id,
      '{}'::uuid[]
    );

  update public.knowledge_requests kr
     set origin_message_id = v_core.message_id,
         updated_at = v_now
   where kr.workspace_id = v_workspace_id
     and kr.id = v_kreq_id;

  return query
    select
      'ok'::text,
      v_kreq_id,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      'open'::text,
      v_kreq_id,
      v_expires_at,
      v_now,
      v_now,
      null::timestamptz,
      false;
end;
$$;

create or replace function private.answer_knowledge_request_in_tx(
  p_knowledge_request_id uuid,
  p_outcome text,
  p_answer text,
  p_note text,
  p_sources jsonb,
  p_uncertainties text[],
  p_as_of_at timestamptz,
  p_idempotency_key text
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  response_id uuid,
  response_outcome text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  as_of_at timestamptz,
  created_at timestamptz,
  replayed boolean,
  current_status text,
  invalid_source_index integer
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
  v_answer text;
  v_note text;
  v_sources jsonb := coalesce(p_sources, '[]'::jsonb);
  v_raw_uncertainties text[] := coalesce(p_uncertainties, '{}'::text[]);
  v_uncertainties text[] := '{}'::text[];
  v_unc text;
  v_has_msg_sources boolean := false;
  v_has_art_sources boolean := false;
  v_msg_ids uuid[] := '{}'::uuid[];
  v_art_ver_ids uuid[] := '{}'::uuid[];
  v_source_conv_ids uuid[] := '{}'::uuid[];
  v_all_conv_ids uuid[] := '{}'::uuid[];
  v_elem jsonb;
  v_payload_hash text;
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_cid uuid;
  v_kconv record;
  v_kconv_found boolean := false;
  v_kreq public.knowledge_requests%rowtype;
  v_existing_resp public.knowledge_responses%rowtype;
  v_now timestamptz;
  v_verified_art_ids uuid[] := '{}'::uuid[];
  v_verified_msg_ids uuid[] := '{}'::uuid[];
  v_lock_msg_ids uuid[] := '{}'::uuid[];
  v_idx integer := 0;
  v_bad_idx integer := null;
  v_origin_ok boolean := false;
  v_thread_root_id uuid := null;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_text text;
  v_msg_blocks jsonb;
  v_core record;
  v_response_id uuid;
  v_stored_as_of_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_knowledge_request_id is null
     or p_outcome is null
     or p_outcome not in ('answered', 'partial', 'unknown', 'restricted', 'declined')
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  if p_outcome in ('unknown', 'restricted', 'declined') then
    if p_answer is not null
       or p_note is not null
       or p_as_of_at is not null
       or pg_catalog.jsonb_typeof(v_sources) <> 'array'
       or pg_catalog.jsonb_array_length(v_sources) > 0
       or coalesce(pg_catalog.array_length(v_raw_uncertainties, 1), 0) > 0 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
    v_answer := null;
    v_note := null;
    v_sources := '[]'::jsonb;
    v_uncertainties := '{}'::text[];
  else
    if p_answer is null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
    v_answer := pg_catalog.btrim(p_answer, E' \t\r\n');
    if pg_catalog.char_length(v_answer) < 1 or pg_catalog.char_length(v_answer) > 12000 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    if p_note is null then
      v_note := null;
    else
      v_note := pg_catalog.btrim(p_note, E' \t\r\n');
      if pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 2000 then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
        return;
      end if;
    end if;

    if not util.are_valid_knowledge_sources(v_sources) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    if pg_catalog.array_position(v_raw_uncertainties, null::text) is not null
       or pg_catalog.cardinality(v_raw_uncertainties) > 10 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    foreach v_unc in array v_raw_uncertainties
    loop
      v_unc := pg_catalog.btrim(v_unc, E' \t\r\n');
      if pg_catalog.char_length(v_unc) < 1 or pg_catalog.char_length(v_unc) > 500 then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
        return;
      end if;
      v_uncertainties := v_uncertainties || v_unc;
    end loop;

    if p_as_of_at is not null and p_as_of_at > pg_catalog.clock_timestamp() + interval '5 minutes' then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    for v_elem in select value from pg_catalog.jsonb_array_elements(v_sources)
    loop
      if (v_elem->>'kind') = 'message' then
        v_has_msg_sources := true;
        v_msg_ids := v_msg_ids || (v_elem->>'messageId')::uuid;
      elsif (v_elem->>'kind') = 'artefact_version' then
        v_has_art_sources := true;
        v_art_ver_ids := v_art_ver_ids || (v_elem->>'artefactVersionId')::uuid;
      end if;
    end loop;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'knowledgeRequestId', p_knowledge_request_id,
          'outcome', p_outcome,
          'answer', v_answer,
          'note', v_note,
          'sources', v_sources,
          'uncertainties', v_uncertainties,
          'asOfAt', case when p_as_of_at is null then null else pg_catalog.to_char(p_as_of_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
  end if;

  select kr.conversation_id, kr.requester_participant_id, kr.recipient_participant_id
    into v_peek
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = p_knowledge_request_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_knowledge_request_visible_to_principal(v_workspace_id, kr.conversation_id, kr.id));

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
    select coalesce(pg_catalog.array_agg(distinct m.conversation_id), '{}'::uuid[])
      into v_source_conv_ids
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids);
  end if;

  if coalesce(pg_catalog.array_length(v_art_ver_ids, 1), 0) > 0 then
    v_source_conv_ids := v_source_conv_ids || coalesce(
      (
        select pg_catalog.array_agg(distinct p.conversation_id)
          from private.peek_artefact_version_conversations_in_tx(v_art_ver_ids) as p
      ),
      '{}'::uuid[]
    );
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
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
      array[v_caller_id, v_peek.requester_participant_id, v_peek.recipient_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;


  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null

  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  select pg_catalog.array_agg(distinct cid order by cid asc)
    into v_all_conv_ids
    from pg_catalog.unnest(array[v_peek.conversation_id] || v_source_conv_ids) as cid
   where cid is not null;

  foreach v_cid in array v_all_conv_ids
  loop
    if v_cid = v_peek.conversation_id then
      select c.id, c.kind, c.archived_at, c.dm_pair_key
        into v_kconv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for no key update;
      v_kconv_found := found;
    else
      perform 1
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for share;
    end if;
  end loop;

  if not v_kconv_found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_all_conv_ids)
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.conversation_id::text asc, cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_peek.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  select *
    into v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.conversation_id = v_peek.conversation_id
     and kr.id = p_knowledge_request_id
   for no key update;

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  select *
    into v_existing_resp
    from public.knowledge_responses r
   where r.workspace_id = v_workspace_id
     and r.knowledge_request_id = v_kreq.id
   limit 1;

  if found
     and v_existing_resp.responder_participant_id = v_caller_id
     and v_existing_resp.idempotency_key = p_idempotency_key then
    if v_existing_resp.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_kreq.id,
        v_existing_resp.id,
        v_existing_resp.outcome,
        v_existing_resp.message_id,
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_kreq.conversation_id
             and m.id = v_existing_resp.message_id
        ),
        null::uuid,
        0,
        v_existing_resp.as_of_at,
        v_existing_resp.created_at,
        true,
        v_kreq.status,
        null::integer;
    return;
  end if;

  if v_caller_id <> v_kreq.recipient_participant_id then
    return query select 'forbidden_actor'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kreq.status = 'expired' then
    return query select 'knowledge_request_expired'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kreq.status = 'open' and v_kreq.expires_at <= v_now then
    update public.knowledge_requests kr
       set status = 'expired',
           expiry_trigger = 'lazy',
           terminal_at = v_now,
           updated_at = v_now
     where kr.workspace_id = v_workspace_id
       and kr.id = v_kreq.id
    returning * into v_kreq;

    return query select 'knowledge_request_expired'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, 'expired'::text, null::integer;
    return;
  end if;

  if private.knowledge_next_status(v_kreq.status, 'answer', 'recipient') is null then
    return query select 'invalid_transition'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kconv.archived_at is not null then
    return query select 'conversation_archived'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kconv.kind = 'dm' then
    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = v_kreq.conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
      return;
    end if;
  end if;

  if v_has_msg_sources and not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_has_art_sources and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_has_art_sources then
    select coalesce(pg_catalog.array_agg(v.version_id), '{}'::uuid[])
      into v_verified_art_ids
      from private.lock_and_verify_citable_artefact_versions_in_tx(v_art_ver_ids, v_caller_id) as v
      join public.conversation_members cm
        on cm.workspace_id = v_workspace_id
       and cm.conversation_id = v.conversation_id
       and (v_principal_kind <> 'external-contact' or v.conversation_id = v_kreq.conversation_id)
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null;
  end if;

  select coalesce(pg_catalog.array_agg(distinct mid order by mid asc), '{}'::uuid[])
    into v_lock_msg_ids
    from pg_catalog.unnest(
      v_msg_ids
      || case when v_kreq.origin_message_id is not null then array[v_kreq.origin_message_id] else '{}'::uuid[] end
    ) as mid
   where mid is not null;

  if coalesce(pg_catalog.array_length(v_lock_msg_ids, 1), 0) > 0 then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_lock_msg_ids)
     order by m.id::text asc
     for share;
  end if;

  if v_has_msg_sources then
    select coalesce(pg_catalog.array_agg(m.id), '{}'::uuid[])
      into v_verified_msg_ids
      from public.messages m
      join public.conversation_members cm
        on cm.workspace_id = m.workspace_id
       and cm.conversation_id = m.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids)
       and m.deleted_at is null
       and (v_principal_kind <> 'external-contact' or (m.conversation_id = v_kreq.conversation_id
         and private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id)));
  end if;

  v_idx := 0;
  for v_elem in select value from pg_catalog.jsonb_array_elements(v_sources)
  loop
    if (v_elem->>'kind') = 'message' then
      if not ((v_elem->>'messageId')::uuid = any(v_verified_msg_ids)) then
        v_bad_idx := v_idx;
        exit;
      end if;
    elsif (v_elem->>'kind') = 'artefact_version' then
      if not ((v_elem->>'artefactVersionId')::uuid = any(v_verified_art_ids)) then
        v_bad_idx := v_idx;
        exit;
      end if;
    end if;
    v_idx := v_idx + 1;
  end loop;

  if v_bad_idx is not null then
    return query select 'invalid_source'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, v_bad_idx;
    return;
  end if;

  if v_kreq.origin_message_id is not null then
    select exists (
      select 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = v_kreq.conversation_id
         and m.id = v_kreq.origin_message_id
         and m.deleted_at is null
         and m.thread_root_message_id is null
    ) into v_origin_ok;
    if v_origin_ok then
      v_thread_root_id := v_kreq.origin_message_id;
    end if;
  end if;

  if exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_kreq.conversation_id
       and cm.participant_id = v_kreq.requester_participant_id
       and cm.revoked_at is null
       and p.revoked_at is null
  ) then
    v_mention_ids := array[v_kreq.requester_participant_id];
  end if;

  if p_outcome in ('unknown', 'restricted', 'declined') then
    v_msg_text := 'Knowledge answer: ' || p_outcome;
    v_stored_as_of_at := null;
  else
    v_msg_text := pg_catalog.left('Knowledge answer (' || p_outcome || '): ' || v_answer, 16000);
    v_stored_as_of_at := coalesce(p_as_of_at, v_now);
  end if;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
    pg_catalog.jsonb_build_object(
      'type', 'knowledge_ref',
      'knowledgeRequestId', v_kreq.id::text,
      'action', 'answer',
      'status', 'responded',
      'outcome', p_outcome
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      v_kreq.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:answer:' || v_kreq.id::text,
      v_payload_hash,
      v_msg_blocks,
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

  v_response_id := pg_catalog.gen_random_uuid();

  insert into public.knowledge_responses (
    id,
    workspace_id,
    conversation_id,
    knowledge_request_id,
    responder_participant_id,
    outcome,
    answer,
    note,
    sources,
    uncertainties,
    as_of_at,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_response_id,
    v_workspace_id,
    v_kreq.conversation_id,
    v_kreq.id,
    v_caller_id,
    p_outcome,
    v_answer,
    v_note,
    v_sources,
    v_uncertainties,
    v_stored_as_of_at,
    v_core.message_id,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  update public.knowledge_requests kr
     set status = 'responded',
         terminal_at = v_now,
         updated_at = v_now
   where kr.workspace_id = v_workspace_id
     and kr.id = v_kreq.id;

  return query
    select
      'ok'::text,
      v_kreq.id,
      v_response_id,
      p_outcome,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_stored_as_of_at,
      v_now,
      false,
      'responded'::text,
      null::integer;
end;
$$;

create or replace function private.cancel_knowledge_request_in_tx(
  p_knowledge_request_id uuid
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  status text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  terminal_at timestamptz,
  replayed boolean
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
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_conv record;
  v_kreq public.knowledge_requests%rowtype;
  v_now timestamptz;
  v_origin_ok boolean := false;
  v_thread_root_id uuid := null;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_blocks jsonb;
  v_msg_hash text;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_knowledge_request_id is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
      return;
    end if;
  end if;

  select kr.conversation_id, kr.requester_participant_id, kr.recipient_participant_id
    into v_peek
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = p_knowledge_request_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_knowledge_request_visible_to_principal(v_workspace_id, kr.conversation_id, kr.id));

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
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
      array[v_caller_id, v_peek.requester_participant_id, v_peek.recipient_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
      return;
    end if;


  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null

  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
   for no key update;

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_peek.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  select *
    into v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.conversation_id = v_peek.conversation_id
     and kr.id = p_knowledge_request_id
   for no key update;

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  if v_caller_id <> v_kreq.requester_participant_id then
    return query select 'forbidden_actor'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if v_kreq.status = 'cancelled' then
    return query
      select
        'ok'::text,
        v_kreq.id,
        'cancelled'::text,
        (
          select m.id
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_kreq.conversation_id
             and m.knowledge_request_id = v_kreq.id
             and m.idempotency_key = 'knowledge:cancel:' || v_kreq.id::text
           limit 1
        ),
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_kreq.conversation_id
             and m.knowledge_request_id = v_kreq.id
             and m.idempotency_key = 'knowledge:cancel:' || v_kreq.id::text
           limit 1
        ),
        null::uuid,
        0,
        v_kreq.terminal_at,
        true;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_kreq.status = 'expired' then
    return query select 'knowledge_request_expired'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if v_kreq.status = 'open' and v_kreq.expires_at <= v_now then
    update public.knowledge_requests kr
       set status = 'expired',
           expiry_trigger = 'lazy',
           terminal_at = v_now,
           updated_at = v_now
     where kr.workspace_id = v_workspace_id
       and kr.id = v_kreq.id
    returning * into v_kreq;

    return query select 'knowledge_request_expired'::text, v_kreq.id, 'expired'::text, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if private.knowledge_next_status(v_kreq.status, 'cancel', 'requester') is null then
    return query select 'invalid_transition'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if v_kreq.origin_message_id is not null then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = v_kreq.conversation_id
       and m.id = v_kreq.origin_message_id
     for share;

    select exists (
      select 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = v_kreq.conversation_id
         and m.id = v_kreq.origin_message_id
         and m.deleted_at is null
         and m.thread_root_message_id is null
    ) into v_origin_ok;
    if v_origin_ok then
      v_thread_root_id := v_kreq.origin_message_id;
    end if;
  end if;

  if exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_kreq.conversation_id
       and cm.participant_id = v_kreq.recipient_participant_id
       and cm.revoked_at is null
       and p.revoked_at is null
  ) then
    v_mention_ids := array[v_kreq.recipient_participant_id];
  end if;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', 'Cancelled knowledge request'),
    pg_catalog.jsonb_build_object(
      'type', 'knowledge_ref',
      'knowledgeRequestId', v_kreq.id::text,
      'action', 'cancel',
      'status', 'cancelled',
      'outcome', null
    )
  );
  v_msg_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_msg_blocks::text, 'UTF8')),
    'hex'
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      v_kreq.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:cancel:' || v_kreq.id::text,
      v_msg_hash,
      v_msg_blocks,
      'knowledge_request',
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

  update public.knowledge_requests kr
     set status = 'cancelled',
         terminal_at = v_now,
         updated_at = v_now
   where kr.workspace_id = v_workspace_id
     and kr.id = v_kreq.id;

  return query
    select
      'ok'::text,
      v_kreq.id,
      'cancelled'::text,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_now,
      false;
end;
$$;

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

  select m.sender_participant_id
    into v_sender_id
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.id = v_outbox.message_id;

  if v_sender_id is null then
    return query select 'not_found'::text, 0, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  insert into public.deliveries (
    workspace_id,
    outbox_id,
    message_id,
    recipient_participant_id,
    connection_id,
    status,
    attempt,
    lease_token,
    lease_expires_at,
    next_attempt_at,
    expires_at,
    redrive_generation,
    created_at,
    updated_at
  )
  select
    v_workspace_id,
    v_outbox.id,
    v_outbox.message_id,
    cm.participant_id,
    c.id,
    'pending',
    0,
    0,
    null,
    v_now,
    v_outbox.created_at + interval '24 hours',
    0,
    v_now,
    v_now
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
     and c.destination_url is not null
  on conflict (workspace_id, outbox_id, connection_id) do nothing;

  select count(*)::integer
    into v_existing_count
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = p_outbox_id;

  v_new_status := private.refresh_outbox_status(v_workspace_id, p_outbox_id);

  return query select 'expanded'::text, v_existing_count, v_new_status;
end;
$$;

create or replace function private.claim_delivery_in_tx(
  p_outbox_id uuid
)
returns table (
  outcome text,
  delivery_id uuid,
  lease_token bigint,
  attempt integer,
  connection_id uuid,
  destination_url text,
  recipient_participant_id uuid,
  expires_at timestamptz,
  next_due_at timestamptz,
  dead_letter_reason text,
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
  v_del public.deliveries%rowtype;
  v_now timestamptz;
  v_next_due timestamptz;
  v_dest_url text;
  v_target_active boolean := false;
  v_has_secret boolean := false;
  v_terminal text;
  v_next_token bigint;
  v_next_attempt integer;
  v_lease_expires timestamptz;
  v_new_outbox_status text;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null
     or p_outbox_id is null
     or p_outbox_id is distinct from v_auth_outbox_id then
    return query select 'forbidden'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, null::timestamptz, null::text, null::text;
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
      return query select 'busy'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, null::timestamptz, null::text, null::text;
      return;
    end if;
    return query select 'not_found'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, null::timestamptz, null::text, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  select *
    into v_del
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = p_outbox_id
     and (
       (d.status = 'pending' and d.next_attempt_at <= v_now)
       or (d.status = 'leased' and d.lease_expires_at <= v_now)
     )
   order by coalesce(d.lease_expires_at, d.next_attempt_at) asc, d.id asc
   for update skip locked
   limit 1;

  if not found then
    select min(
      case
        when d.status = 'pending' then d.next_attempt_at
        else d.lease_expires_at
      end
    )
      into v_next_due
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.outbox_id = p_outbox_id
       and d.status in ('pending', 'leased');

    return query select 'none'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, v_next_due, null::text, v_outbox.status;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_del.status = 'leased' then
    insert into private.delivery_attempts (
      workspace_id,
      delivery_id,
      lease_token,
      attempt_number,
      redrive_generation,
      outcome,
      failure_code,
      http_status,
      started_at,
      finished_at
    ) values (
      v_workspace_id,
      v_del.id,
      v_del.lease_token,
      v_del.attempt,
      v_del.redrive_generation,
      'retry',
      'LEASE_EXPIRED',
      null,
      coalesce(v_del.updated_at, v_now),
      v_now
    );
  end if;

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

  if not v_target_active then
    v_terminal := 'TARGET_REVOKED';
  elsif v_del.expires_at <= v_now then
    v_terminal := 'TTL_EXPIRED';
  elsif v_del.attempt >= 8 then
    v_terminal := 'MAX_ATTEMPTS';
  else
    select exists (
      select 1
        from private.read_outbound_sign_envelopes(v_workspace_id, v_del.connection_id)
    ) into v_has_secret;
    if not v_has_secret then
      v_terminal := 'MISSING_SIGNING_SECRET';
    end if;
  end if;

  v_next_token := v_del.lease_token + 1;

  if v_terminal is not null then
    update public.deliveries d
       set status = 'dead_letter',
           lease_token = v_next_token,
           lease_expires_at = null,
           last_failure_code = v_terminal,
           dead_letter_reason = v_terminal,
           updated_at = v_now
     where d.workspace_id = v_workspace_id
       and d.id = v_del.id;

    insert into private.delivery_attempts (
      workspace_id,
      delivery_id,
      lease_token,
      attempt_number,
      redrive_generation,
      outcome,
      failure_code,
      http_status,
      started_at,
      finished_at
    ) values (
      v_workspace_id,
      v_del.id,
      v_next_token,
      v_del.attempt,
      v_del.redrive_generation,
      'dead_letter',
      v_terminal,
      null,
      v_now,
      v_now
    );

    v_new_outbox_status := private.refresh_outbox_status(v_workspace_id, p_outbox_id);

    return query
      select
        'dead_lettered'::text,
        v_del.id,
        v_next_token,
        v_del.attempt,
        v_del.connection_id,
        null::text,
        v_del.recipient_participant_id,
        v_del.expires_at,
        null::timestamptz,
        v_terminal,
        v_new_outbox_status;
    return;
  end if;

  v_next_attempt := v_del.attempt + 1;
  v_lease_expires := v_now + interval '90 seconds';

  update public.deliveries d
     set status = 'leased',
         lease_token = v_next_token,
         attempt = v_next_attempt,
         lease_expires_at = v_lease_expires,
         updated_at = v_now
   where d.workspace_id = v_workspace_id
     and d.id = v_del.id;

  v_new_outbox_status := private.refresh_outbox_status(v_workspace_id, p_outbox_id);

  return query
    select
      'claimed'::text,
      v_del.id,
      v_next_token,
      v_next_attempt,
      v_del.connection_id,
      v_dest_url,
      v_del.recipient_participant_id,
      v_del.expires_at,
      null::timestamptz,
      null::text,
      v_new_outbox_status;
end;
$$;

drop function private.load_delivery_payload_in_tx(uuid, bigint);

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

  select c.delivery_payload_mode into v_mode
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
      'correlationId', m.correlation_id,
      'causationId', m.causation_id,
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

create or replace function private.redrive_deliveries_in_tx(
  p_delivery_id uuid,
  p_connection_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  connection_id uuid,
  redriven jsonb,
  skipped_inactive integer,
  has_more boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller_ok boolean := false;
  v_del public.deliveries%rowtype;
  v_outbox public.outbox_events%rowtype;
  v_conn record;
  v_target_ok boolean := false;
  v_now timestamptz;
  v_expires timestamptz;
  v_new_gen integer;
  v_candidate_ids uuid[] := '{}'::uuid[];
  v_eligible_total integer := 0;
  v_skipped integer := 0;
  v_has_more boolean := false;
  v_outbox_ids uuid[] := '{}'::uuid[];
  v_redriven_outbox_ids uuid[] := '{}'::uuid[];
  v_locked_outbox_id uuid;
  v_redriven_items jsonb := '[]'::jsonb;
  v_redriven_ids uuid[] := '{}'::uuid[];
  v_row record;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  if (p_delivery_id is null and p_connection_id is null)
     or (p_delivery_id is not null and p_connection_id is not null)
     or (p_connection_id is not null and (p_limit is null or p_limit < 1 or p_limit > 50))
     or (p_delivery_id is not null and p_limit is not null) then
    return query select 'invalid_input'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null
   for share;

  if coalesce(v_caller_ok, false) is false
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  if p_delivery_id is not null then
    select *
      into v_del
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.id = p_delivery_id;

    if not found then
      return query select 'not_found'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    select *
      into v_outbox
      from public.outbox_events oe
     where oe.workspace_id = v_workspace_id
       and oe.id = v_del.outbox_id
     for no key update;

    select *
      into v_del
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.id = p_delivery_id
     for update;

    if not found then
      return query select 'not_found'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    if v_del.status <> 'dead_letter' then
      return query select 'not_dead_letter'::text, v_del.connection_id, '[]'::jsonb, 0, false;
      return;
    end if;

    select exists (
      select 1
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
         and cm.revoked_at is null
    ) into v_target_ok;

    if not v_target_ok then
      return query select 'target_inactive'::text, v_del.connection_id, '[]'::jsonb, 0, false;
      return;
    end if;

    v_now := pg_catalog.clock_timestamp();
    v_expires := v_now + interval '24 hours';
    v_new_gen := v_del.redrive_generation + 1;

    update public.deliveries d
       set status = 'pending',
           attempt = 0,
           lease_expires_at = null,
           next_attempt_at = v_now,
           expires_at = v_expires,
           redrive_generation = v_new_gen,
           last_failure_code = null,
           dead_letter_reason = null,
           updated_at = v_now
     where d.workspace_id = v_workspace_id
       and d.id = v_del.id;

    perform private.refresh_outbox_status(v_workspace_id, v_del.outbox_id);

    perform private.record_delivery_audit(
      v_workspace_id,
      v_caller_id,
      'delivery.redriven',
      'delivery',
      v_del.id,
      pg_catalog.jsonb_build_object(
        'mode', 'single',
        'connectionId', v_del.connection_id,
        'deliveryId', v_del.id,
        'outboxId', v_del.outbox_id,
        'redriveGeneration', v_new_gen
      )
    );

    return query
      select
        'ok'::text,
        v_del.connection_id,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'deliveryId', v_del.id,
            'outboxId', v_del.outbox_id,
            'expiresAt', pg_catalog.to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'redriveGeneration', v_new_gen
          )
        ),
        0,
        false;
    return;
  end if;

  select c.id, c.participant_id, c.status, c.revoked_at, c.destination_url, c.contact_id
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  if not found then
    return query select 'connection_unavailable'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id
       and p.revoked_at is null
       and ((p.kind in ('agent', 'service') and v_conn.contact_id is null)
           or (p.kind = 'external_contact' and v_conn.contact_id is not null
             and exists (
             select 1 from public.deliveries d join public.outbox_events oe
               on oe.workspace_id = d.workspace_id and oe.id = d.outbox_id
              where d.workspace_id = v_workspace_id and d.connection_id = p_connection_id
                and d.status = 'dead_letter' and d.recipient_participant_id = p.id
                and private.contact_can_receive_wake(v_workspace_id, oe.conversation_id, p.id, oe.message_id))))
  ) into v_target_ok;

  if v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or v_conn.destination_url is null
     or not v_target_ok then
    return query select 'target_inactive'::text, p_connection_id, '[]'::jsonb, 0, false;
    return;
  end if;

  select count(*)::integer
    into v_skipped
    from public.deliveries d
    join public.outbox_events oe
      on oe.workspace_id = d.workspace_id
     and oe.id = d.outbox_id
   where d.workspace_id = v_workspace_id
     and d.connection_id = p_connection_id
     and d.status = 'dead_letter'
     and not exists (
       select 1
         from public.conversation_members cm
        where cm.workspace_id = v_workspace_id
          and cm.conversation_id = oe.conversation_id
          and cm.participant_id = d.recipient_participant_id
          and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, oe.conversation_id, cm.participant_id, oe.message_id))
     );

  select
    coalesce(pg_catalog.array_agg(sel.id order by sel.updated_at asc, sel.id asc), '{}'::uuid[]),
    count(*)::integer
    into v_candidate_ids, v_eligible_total
    from (
      select d.id, d.updated_at
        from public.deliveries d
        join public.outbox_events oe
          on oe.workspace_id = d.workspace_id
         and oe.id = d.outbox_id
       where d.workspace_id = v_workspace_id
         and d.connection_id = p_connection_id
         and d.status = 'dead_letter'
         and exists (
           select 1
             from public.conversation_members cm
            where cm.workspace_id = v_workspace_id
              and cm.conversation_id = oe.conversation_id
              and cm.participant_id = d.recipient_participant_id
              and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, oe.conversation_id, cm.participant_id, oe.message_id))
         )
       order by d.updated_at asc, d.id asc
       limit p_limit + 1
    ) sel;

  if v_eligible_total > p_limit then
    v_has_more := true;
    v_candidate_ids := v_candidate_ids[1:p_limit];
  end if;

  if coalesce(pg_catalog.array_length(v_candidate_ids, 1), 0) = 0 then
    return query select 'ok'::text, p_connection_id, '[]'::jsonb, v_skipped, false;
    return;
  end if;

  select coalesce(pg_catalog.array_agg(distinct d.outbox_id order by d.outbox_id asc), '{}'::uuid[])
    into v_outbox_ids
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.id = any(v_candidate_ids);

  perform 1
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = any(v_outbox_ids)
   order by oe.id asc
   for no key update;

  perform 1
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.id = any(v_candidate_ids)
   order by d.id asc
   for update;

  select exists (
    select 1
      from public.connections c
      join public.participants p
        on p.workspace_id = c.workspace_id
       and p.id = c.participant_id
     where c.workspace_id = v_workspace_id
       and c.id = p_connection_id
       and c.status = 'active'
       and c.revoked_at is null
       and c.destination_url is not null
       and p.revoked_at is null
       and ((p.kind in ('agent', 'service') and c.contact_id is null)
           or (p.kind = 'external_contact' and c.contact_id is not null
             and exists (
             select 1 from public.deliveries d join public.outbox_events oe
               on oe.workspace_id = d.workspace_id and oe.id = d.outbox_id
              where d.workspace_id = v_workspace_id and d.connection_id = p_connection_id
                and d.status = 'dead_letter' and d.recipient_participant_id = p.id
                and private.contact_can_receive_wake(v_workspace_id, oe.conversation_id, p.id, oe.message_id))))
  ) into v_target_ok;

  if not v_target_ok then
    return query select 'target_inactive'::text, p_connection_id, '[]'::jsonb, v_skipped, false;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_expires := v_now + interval '24 hours';

  for v_row in
    select
      d.id,
      d.outbox_id,
      d.recipient_participant_id,
      d.redrive_generation,
      oe.conversation_id, oe.message_id
      from public.deliveries d
      join public.outbox_events oe
        on oe.workspace_id = d.workspace_id
       and oe.id = d.outbox_id
     where d.workspace_id = v_workspace_id
       and d.id = any(v_candidate_ids)
       and d.status = 'dead_letter'
     order by d.updated_at asc, d.id asc
  loop
    if exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_row.conversation_id
         and cm.participant_id = v_row.recipient_participant_id
         and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, v_row.conversation_id, cm.participant_id, v_row.message_id))
    ) then
      v_new_gen := v_row.redrive_generation + 1;
      update public.deliveries d
         set status = 'pending',
             attempt = 0,
             lease_expires_at = null,
             next_attempt_at = v_now,
             expires_at = v_expires,
             redrive_generation = v_new_gen,
             last_failure_code = null,
             dead_letter_reason = null,
             updated_at = v_now
       where d.workspace_id = v_workspace_id
         and d.id = v_row.id;

      v_redriven_ids := pg_catalog.array_append(v_redriven_ids, v_row.id);
      if not (v_row.outbox_id = any(v_redriven_outbox_ids)) then
        v_redriven_outbox_ids := pg_catalog.array_append(v_redriven_outbox_ids, v_row.outbox_id);
      end if;
      v_redriven_items := v_redriven_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'deliveryId', v_row.id,
          'outboxId', v_row.outbox_id,
          'expiresAt', pg_catalog.to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'redriveGeneration', v_new_gen
        )
      );
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  if coalesce(pg_catalog.array_length(v_redriven_ids, 1), 0) > 0 then
    foreach v_locked_outbox_id in array v_redriven_outbox_ids
    loop
      perform private.refresh_outbox_status(v_workspace_id, v_locked_outbox_id);
    end loop;

    perform private.record_delivery_audit(
      v_workspace_id,
      v_caller_id,
      'delivery.redriven',
      'connection',
      p_connection_id,
      pg_catalog.jsonb_build_object(
        'mode', 'batch',
        'connectionId', p_connection_id,
        'deliveryIds', pg_catalog.to_jsonb(v_redriven_ids),
        'count', pg_catalog.array_length(v_redriven_ids, 1),
        'skippedInactive', v_skipped
      )
    );
  end if;

  select exists (
    select 1
      from public.deliveries d
      join public.outbox_events oe
        on oe.workspace_id = d.workspace_id
       and oe.id = d.outbox_id
     where d.workspace_id = v_workspace_id
       and d.connection_id = p_connection_id
       and d.status = 'dead_letter'
       and exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = oe.conversation_id
            and cm.participant_id = d.recipient_participant_id
            and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, v_row.conversation_id, cm.participant_id, v_row.message_id))
       )
  ) into v_has_more;

  return query select 'ok'::text, p_connection_id, v_redriven_items, v_skipped, v_has_more;
end;
$$;

drop function if exists private.create_connection_in_tx(uuid, text, text, text, text, text, text);
drop function if exists private.create_connection_in_tx(uuid, text, text, text, text, text, text, text);

create or replace function private.create_connection_in_tx(
  p_participant_id uuid,
  p_display_name text,
  p_participant_kind text,
  p_transport text,
  p_provider text,
  p_destination_url text,
  p_destination_host text,
  p_delivery_payload_mode text default 'full'
)
returns table (
  outcome text,
  connection_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  transport text,
  provider text,
  status text,
  destination_url text,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_caller_ok boolean;
  v_contact_id uuid;
  v_target_participant public.participants%rowtype;
  v_created_conn public.connections%rowtype;
  v_trimmed_name text := case when p_display_name is null then null else pg_catalog.btrim(p_display_name) end;
  v_trimmed_provider text := case when p_provider is null then null else pg_catalog.lower(pg_catalog.btrim(p_provider)) end;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_delivery_payload_mode is null or p_delivery_payload_mode not in ('full','pointer')
     or p_transport is null
     or p_transport not in ('mcp', 'webhook', 'rest', 'a2a')
     or v_trimmed_provider is null
     or v_trimmed_provider !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if (p_destination_url is null) <> (p_destination_host is null)
     or (
       p_destination_url is not null
       and (
         pg_catalog.char_length(p_destination_url) > 2048
         or p_destination_url !~ '^https://'
         or p_destination_host !~ '^[a-z0-9.-]{1,253}$'
       )
     ) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is not null
     and (p_display_name is not null or p_participant_kind is not null) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is null then
    if v_trimmed_name is null
       or pg_catalog.char_length(v_trimmed_name) < 1
       or pg_catalog.char_length(v_trimmed_name) > 120
       or p_participant_kind is null
       or p_participant_kind not in ('agent', 'service') then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select true
      into v_caller_ok
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.role in ('owner', 'admin')
       and p.revoked_at is null
       for share;

    if coalesce(v_caller_ok, false) is false then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    insert into public.participants (
      workspace_id,
      kind,
      role,
      user_id,
      display_name
    ) values (
      v_workspace_id,
      p_participant_kind,
      'member',
      null,
      v_trimmed_name
    )
    returning * into v_target_participant;
  else
    if p_transport = 'webhook' then
      v_contact_id := private.contact_webhook_target(v_workspace_id, p_participant_id);
    end if;
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, p_participant_id])
     order by p.id asc
       for share;

    select true
      into v_caller_ok
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.role in ('owner', 'admin')
       and p.revoked_at is null;

    if coalesce(v_caller_ok, false) is false then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_target_participant
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_participant_id
       and (p.kind in ('agent', 'service') or (p.kind = 'external_contact' and v_contact_id is not null))
       and p.revoked_at is null;

    if v_contact_id is not null and p_destination_url is null then
      return query select 'destination_required'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;
    if v_target_participant.id is null or (v_contact_id is not null and exists (
      select 1 from public.connections c where c.workspace_id = v_workspace_id
        and c.contact_id = v_contact_id and c.status = 'active')) then
      return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;
  end if;

  insert into public.connections (
    workspace_id,
    participant_id,
    transport,
    provider,
    status,
    destination_url,
    contact_id,
    delivery_payload_mode,
    created_by_participant_id,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_target_participant.id,
    p_transport,
    v_trimmed_provider,
    'active',
    p_destination_url,
    v_contact_id,
    case when v_contact_id is null then p_delivery_payload_mode else 'pointer' end,
    v_caller_id,
    v_now,
    v_now
  )
  returning * into v_created_conn;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.created',
    'connection',
    v_created_conn.id,
    pg_catalog.jsonb_build_object(
      'participantId', v_target_participant.id,
      'participantKind', v_target_participant.kind,
      'transport', v_created_conn.transport,
      'provider', v_created_conn.provider,
      'destinationHost', p_destination_host
    )
  );

  return query
    select
      'ok'::text,
      v_created_conn.id,
      v_target_participant.id,
      v_target_participant.display_name,
      v_target_participant.kind,
      v_created_conn.transport,
      v_created_conn.provider,
      v_created_conn.status,
      v_created_conn.destination_url,
      v_created_conn.created_at;
end;
$$;

drop function private.list_workspace_connections();

create or replace function private.list_workspace_connections()
returns table (
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer,
  contact_id uuid,
  delivery_payload_mode text
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.participant_id,
    p.display_name,
    p.kind,
    c.transport,
    c.provider,
    c.status,
    c.destination_url,
    c.revoked_at,
    c.revoke_reason,
    c.created_at,
    c.updated_at,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'inbound_verify'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_inbound_secret_count,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'outbound_sign'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_outbound_secret_count,
    c.contact_id,
    c.delivery_payload_mode
  from public.connections c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  where private.current_principal_kind() = 'human'
    and private.is_workspace_admin()
    and c.workspace_id = private.current_workspace_id()
  order by c.created_at desc, c.id asc
$$;

create or replace function private.notify_realtime_row()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_payload jsonb;
  v_root_message_id uuid;
  v_deleted_at timestamptz;
  v_sequence bigint;
begin
  if v_table = 'public.messages' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.created',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'm', new.id,
          'r', new.thread_root_message_id,
          's', new.sequence::text
        )
      );
    elsif tg_op = 'UPDATE' then
      if old.deleted_at is null and new.deleted_at is not null then
        v_payload := pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            't', 'message.deleted',
            'w', new.workspace_id,
            'c', new.conversation_id,
            'm', new.id,
            'r', new.thread_root_message_id,
            's', new.sequence::text
          )
        );
      elsif new.blocks is distinct from old.blocks then
        v_payload := pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            't', 'message.updated',
            'w', new.workspace_id,
            'c', new.conversation_id,
            'm', new.id,
            'r', new.thread_root_message_id,
            's', new.sequence::text
          )
        );
      else
        return null;
      end if;
    else
      return null;
    end if;
  elsif v_table = 'public.message_mentions' then
    if tg_op = 'INSERT' then
      select m.thread_root_message_id, m.deleted_at, m.sequence
        into v_root_message_id, v_deleted_at, v_sequence
        from public.messages m
       where m.workspace_id = new.workspace_id
         and m.conversation_id = new.conversation_id
         and m.id = new.message_id;
      if not found or v_deleted_at is not null then
        return null;
      end if;
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'm', new.message_id,
          'r', v_root_message_id,
          's', v_sequence::text
        )
      );
    elsif tg_op = 'DELETE' then
      select m.thread_root_message_id, m.deleted_at, m.sequence
        into v_root_message_id, v_deleted_at, v_sequence
        from public.messages m
       where m.workspace_id = old.workspace_id
         and m.conversation_id = old.conversation_id
         and m.id = old.message_id;
      if not found or v_deleted_at is not null then
        return null;
      end if;
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.updated',
          'w', old.workspace_id,
          'c', old.conversation_id,
          'm', old.message_id,
          'r', v_root_message_id,
          's', v_sequence::text
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.conversation_members' then
    if tg_name = 'conversation_members_notify_realtime_read_cursor' then
      if tg_op = 'UPDATE' and new.last_read_sequence is distinct from old.last_read_sequence then
        v_payload := pg_catalog.jsonb_build_object(
          't', 'read_cursor.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'p', new.participant_id
        );
      else
        return null;
      end if;
    elsif tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'p', new.participant_id
      );
    elsif tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', old.workspace_id,
        'c', old.conversation_id,
        'p', old.participant_id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.role is distinct from old.role) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'p', new.participant_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.conversations' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'conversation.updated',
        'w', old.workspace_id,
        'c', old.id
      );
    elsif tg_op = 'UPDATE' and new.archived_at is distinct from old.archived_at then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'conversation.updated',
        'w', new.workspace_id,
        'c', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.channels' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    elsif tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', old.workspace_id,
        'c', old.conversation_id
      );
    elsif tg_op = 'UPDATE'
      and (
        new.slug is distinct from old.slug
        or new.name is distinct from old.name
        or new.purpose is distinct from old.purpose
        or new.instruction_version is distinct from old.instruction_version
      ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.channel_instruction_versions' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.participants' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.participant',
        'w', old.workspace_id,
        'p', old.id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.role is distinct from old.role) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.participant',
        'w', new.workspace_id,
        'p', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.connections' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.connection',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE' and (new.status is distinct from old.status or new.revoked_at is distinct from old.revoked_at) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.connection',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.contacts' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.contact',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.scopes is distinct from old.scopes or new.status is distinct from old.status) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.contact',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'private.credentials' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.credential',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE'
      and (
        new.revoked_at is distinct from old.revoked_at
        or new.expires_at is distinct from old.expires_at
        or new.scopes is distinct from old.scopes
      ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.credential',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  else
    raise exception 'unexpected realtime trigger table: %', v_table;
  end if;

  perform pg_catalog.pg_notify('nech_realtime', v_payload::text);
  return null;
end;
$$;

create or replace function private.list_discoverable_public_channels()
returns table (
  conversation_id uuid,
  slug text,
  name text,
  purpose text,
  is_member boolean,
  can_join boolean
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    ch.conversation_id,
    ch.slug,
    ch.name,
    ch.purpose,
    (cm.participant_id is not null and cm.revoked_at is null) as is_member,
    (
      cm.participant_id is null
      or (cm.revoked_at is not null and coalesce(cm.removal_reason, '') = 'voluntary_leave')
    ) as can_join
  from public.channels ch
  join public.conversations c
    on c.workspace_id = ch.workspace_id
   and c.id = ch.conversation_id
  left join public.conversation_members cm
    on cm.workspace_id = ch.workspace_id
   and cm.conversation_id = ch.conversation_id
   and cm.participant_id = private.current_participant_id()
  where private.is_internal_workspace_principal()
    and private.has_scope('messages:read')
    and ch.workspace_id = private.current_workspace_id()
    and c.kind = 'public_channel'
    and c.archived_at is null
  order by ch.slug asc, ch.conversation_id asc
$$;

create or replace function private.guard_conversation_member_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_info record;
  v_target record;
  v_caller_id uuid := private.current_participant_id();
  v_is_manager boolean;
  v_conv_last_sequence bigint;
begin
  if current_user = 'nech_message_writer' then
    if new.workspace_id is distinct from old.workspace_id
       or new.conversation_id is distinct from old.conversation_id
       or new.participant_id is distinct from old.participant_id
       or new.role is distinct from old.role
       or new.revoked_at is distinct from old.revoked_at
       or new.removal_reason is distinct from old.removal_reason
       or new.history_mode is distinct from old.history_mode
       or new.history_floor_sequence is distinct from old.history_floor_sequence
       or new.created_at is distinct from old.created_at then
      raise exception 'message writer can only advance last_read_sequence' using errcode = '42501';
    end if;

    if old.revoked_at is not null or new.last_read_sequence < old.last_read_sequence then
      raise exception 'invalid monotonic read cursor transition' using errcode = '23514';
    end if;

    select c.last_sequence
      into v_conv_last_sequence
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id;

    if not found or new.last_read_sequence > v_conv_last_sequence then
      raise exception 'last_read_sequence cannot exceed conversation last_sequence' using errcode = '23514';
    end if;

    return new;
  end if;

  if new.history_mode is distinct from old.history_mode
     or new.history_floor_sequence is distinct from old.history_floor_sequence
     or (old.role = 'guest' and old.revoked_at is not null and new.revoked_at is null) then
    raise exception 'guest history is immutable' using errcode = '23514';
  end if;

  if current_user <> 'nech_tenant' then
    return new;
  end if;

  if new.last_read_sequence is distinct from old.last_read_sequence then
    raise exception 'last_read_sequence must be updated via mark_conversation_read_in_tx' using errcode = '42501';
  end if;

  select info.kind, info.archived_at, info.channel_slug
    into v_info
    from private.read_conversation_guard_info(old.workspace_id, old.conversation_id) info;

  if not found or v_info.archived_at is not null or v_info.kind = 'dm' then
    raise exception 'unauthorized conversation member update' using errcode = '42501';
  end if;

  select target.kind, target.revoked_at
    into v_target
    from private.read_participant_guard_info(old.workspace_id, old.participant_id) target;

  if not found then
    raise exception 'target workspace participant not found' using errcode = '42501';
  end if;

  if v_target.kind = 'external_contact' and new.role <> 'guest' then
    raise exception 'external contact role must remain guest' using errcode = '42501';
  end if;

  if old.revoked_at is not null and new.revoked_at is null then
    if v_target.revoked_at is not null then
      raise exception 'cannot reinstate revoked workspace participant' using errcode = '42501';
    end if;
    if v_info.kind = 'group_dm' and v_target.kind not in ('human', 'agent', 'service') then
      raise exception 'external contact cannot join group_dm' using errcode = '42501';
    end if;
  end if;

  if v_info.kind in ('public_channel', 'private_channel') then
    v_is_manager := private.can_manage_channel(old.workspace_id, old.conversation_id);

    if new.role is distinct from old.role and not v_is_manager then
      raise exception 'unauthorized member role update' using errcode = '42501';
    end if;

    if old.role = 'owner'
       and old.revoked_at is null
       and v_target.revoked_at is null
       and (new.revoked_at is not null or new.role <> 'owner')
       and private.count_active_channel_owners(old.workspace_id, old.conversation_id) <= 1 then
      raise exception 'cannot leave or demote sole active channel owner' using errcode = '42501';
    end if;

    if old.revoked_at is not null and new.revoked_at is null then
      if not v_is_manager then
        if old.participant_id is distinct from v_caller_id
           or old.removal_reason is distinct from 'voluntary_leave'
           or not private.can_join_public_channel(old.workspace_id, old.conversation_id) then
          raise exception 'admin-removed member cannot self-rejoin' using errcode = '42501';
        end if;
      end if;
    end if;

    if old.revoked_at is not null and new.revoked_at is not null then
      if not v_is_manager or new.removal_reason is distinct from old.removal_reason then
        raise exception 'cannot mutate revoked conversation membership' using errcode = '42501';
      end if;
    end if;

    if old.revoked_at is null and new.revoked_at is not null then
      if not v_is_manager and (old.participant_id is distinct from v_caller_id or new.removal_reason is distinct from 'voluntary_leave') then
        raise exception 'member can only voluntarily leave self' using errcode = '42501';
      end if;
    end if;

    return new;
  end if;

  if v_info.kind = 'group_dm' then
    if new.role is distinct from old.role then
      raise exception 'group_dm role cannot change' using errcode = '42501';
    end if;
    if old.revoked_at is not null and new.revoked_at is not null then
      raise exception 'cannot mutate revoked group_dm membership' using errcode = '42501';
    end if;
    if old.revoked_at is null and new.revoked_at is not null then
      if old.participant_id is distinct from v_caller_id or new.removal_reason is distinct from 'voluntary_leave' then
        raise exception 'group_dm supports voluntary self-leave only' using errcode = '42501';
      end if;
    end if;
    if old.revoked_at is not null and new.revoked_at is null then
      if old.participant_id = v_caller_id or not private.is_conversation_member(old.workspace_id, old.conversation_id) then
        raise exception 'only active group_dm members can re-add a departed member' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;

  raise exception 'unauthorized conversation member update' using errcode = '42501';
end;
$$;

create or replace function private.can_insert_conversation_member(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_target_participant_id uuid,
  p_target_role text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_creator uuid;
  v_archived_at timestamptz;
  v_dm_pair_key text;
  v_target_kind text;
  v_caller_id uuid := private.current_participant_id();
  v_member_count integer;
begin
  if p_workspace_id is null
     or p_conversation_id is null
     or p_target_participant_id is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or not private.is_internal_workspace_principal() then
    return false;
  end if;

  select c.kind, c.created_by_participant_id, c.archived_at, c.dm_pair_key
    into v_kind, v_creator, v_archived_at, v_dm_pair_key
    from public.conversations c
   where c.workspace_id = p_workspace_id
     and c.id = p_conversation_id;

  if not found or v_archived_at is not null then
    return false;
  end if;

  select p.kind
    into v_target_kind
    from public.participants p
   where p.workspace_id = p_workspace_id
     and p.id = p_target_participant_id
     and p.revoked_at is null;

  if not found then
    return false;
  end if;

  if v_kind in ('public_channel', 'private_channel') then
    if p_target_participant_id = v_caller_id
       and p_target_role = 'member'
       and private.can_join_public_channel(p_workspace_id, p_conversation_id) then
      return true;
    end if;

    if v_creator = v_caller_id and private.has_scope('channels:write') then
      select count(*)::integer
        into v_member_count
        from public.conversation_members cm
       where cm.workspace_id = p_workspace_id
         and cm.conversation_id = p_conversation_id;

      if v_member_count = 0 and p_target_participant_id = v_caller_id and p_target_role = 'owner' then
        return true;
      end if;
    end if;

    if private.can_manage_channel(p_workspace_id, p_conversation_id) then
      if v_target_kind = 'external_contact' then
        return p_target_role = 'guest' and exists (
          select 1 from public.contacts ct where ct.workspace_id = p_workspace_id
            and ct.participant_id = p_target_participant_id and ct.status = 'active');
      end if;
      return p_target_role in ('owner', 'member');
    end if;

    return false;
  end if;

  if v_kind = 'dm' then
    if not private.has_scope('conversations:write')
       or v_creator is distinct from v_caller_id
       or v_target_kind not in ('human', 'agent', 'service')
       or p_target_role <> 'member' then
      return false;
    end if;

    return v_dm_pair_key is not null
      and (
        p_target_participant_id::text = pg_catalog.split_part(v_dm_pair_key, ':', 1)
        or p_target_participant_id::text = pg_catalog.split_part(v_dm_pair_key, ':', 2)
      );
  end if;

  if v_kind = 'group_dm' then
    if not private.has_scope('conversations:write')
       or v_target_kind not in ('human', 'agent', 'service')
       or p_target_role not in ('owner', 'member') then
      return false;
    end if;

    if private.is_conversation_member(p_workspace_id, p_conversation_id) then
      return p_target_role = 'member';
    end if;

    if v_creator = v_caller_id then
      select count(*)::integer
        into v_member_count
        from public.conversation_members cm
       where cm.workspace_id = p_workspace_id
         and cm.conversation_id = p_conversation_id;

      if v_member_count = 0 and p_target_participant_id = v_caller_id and p_target_role = 'owner' then
        return true;
      end if;
    end if;

    return false;
  end if;

  return false;
end;
$$;

create or replace function private.preflight_publish_artefact_in_tx(
  p_conversation_id uuid,
  p_artefact_id uuid,
  p_is_new_artefact boolean,
  p_request_id uuid,
  p_source_message_id uuid,
  p_title text,
  p_description text,
  p_filename text,
  p_declared_mime_type text,
  p_detected_mime_type text,
  p_size_bytes bigint,
  p_sha256 text,
  p_idempotency_key text
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  conversation_id uuid,
  request_id uuid,
  source_message_id uuid,
  title text,
  description text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  scan_status text,
  scan_verdict text,
  scanned_at timestamptz,
  created_by_participant_id uuid,
  uploaded_by_participant_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  artefact_latest_version_number integer,
  artefact_revoked_at timestamptz,
  artefact_revoked_by_participant_id uuid,
  artefact_revoke_reason text,
  artefact_created_at timestamptz,
  artefact_updated_at timestamptz,
  scan_engine text,
  version_revoked_at timestamptz,
  version_revoked_by_participant_id uuid,
  version_revoke_reason text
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
  v_title text;
  v_description text;
  v_filename text;
  v_declared_mime text;
  v_detected_mime text;
  v_sha256 text;
  v_payload_hash text;
  v_conv record;
  v_dm_peer_id uuid := null;
  v_art public.artefacts%rowtype;
  v_existing public.artefact_versions%rowtype;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_is_new_artefact is null
     or p_filename is null
     or p_declared_mime_type is null
     or p_detected_mime_type is null
     or p_size_bytes is null
     or p_sha256 is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if p_is_new_artefact then
    if p_title is null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
    v_title := pg_catalog.btrim(p_title, E' \t\r\n');
    v_description := case when p_description is null then null else pg_catalog.btrim(p_description, E' \t\r\n') end;
    if pg_catalog.char_length(v_title) < 1
       or pg_catalog.char_length(v_title) > 200
       or (v_description is not null and (pg_catalog.char_length(v_description) < 1 or pg_catalog.char_length(v_description) > 2000)) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  else
    if p_artefact_id is null or p_title is not null or p_description is not null or p_request_id is not null or p_source_message_id is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
    v_title := null;
    v_description := null;
  end if;

  v_filename := pg_catalog.btrim(p_filename, E' \t\r\n');
  v_declared_mime := pg_catalog.lower(pg_catalog.btrim(p_declared_mime_type, E' \t\r\n'));
  v_detected_mime := pg_catalog.lower(pg_catalog.btrim(p_detected_mime_type, E' \t\r\n'));
  v_sha256 := pg_catalog.lower(pg_catalog.btrim(p_sha256, E' \t\r\n'));

  if pg_catalog.char_length(v_filename) < 1
     or pg_catalog.char_length(v_filename) > 255
     or pg_catalog.char_length(v_declared_mime) < 1
     or pg_catalog.char_length(v_declared_mime) > 128
     or pg_catalog.char_length(v_detected_mime) < 1
     or pg_catalog.char_length(v_detected_mime) > 128
     or p_size_bytes < 1
     or p_size_bytes > 104857600
     or v_sha256 !~ '^[0-9a-f]{64}$'
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if not private.has_scope('artefacts:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if not private.is_active_principal() then
    return query select 'forbidden_principal'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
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
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'artefactId', case when p_is_new_artefact then null else p_artefact_id end,
          'requestId', p_request_id,
          'sourceMessageId', p_source_message_id,
          'title', v_title,
          'description', v_description,
          'filename', v_filename,
          'declaredMimeType', v_declared_mime,
          'detectedMimeType', v_detected_mime,
          'sizeBytes', p_size_bytes,
          'sha256', v_sha256
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  select *
    into v_existing
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.conversation_id = p_conversation_id
     and av.uploaded_by_participant_id = v_caller_id
     and av.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;

    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = v_existing.artefact_id;

    return query
      select
        'replayed'::text,
        v_art.id,
        v_existing.id,
        v_existing.version_number,
        v_art.conversation_id,
        v_art.request_id,
        v_art.source_message_id,
        v_art.title,
        v_art.description,
        v_existing.filename,
        v_existing.declared_mime_type,
        v_existing.detected_mime_type,
        v_existing.size_bytes,
        v_existing.sha256,
        v_existing.scan_status,
        v_existing.scan_verdict,
        v_existing.scanned_at,
        v_art.created_by_participant_id,
        v_existing.uploaded_by_participant_id,
        v_existing.created_at,
        v_existing.updated_at,
        v_art.latest_version_number,
        v_art.revoked_at,
        v_art.revoked_by_participant_id,
        v_art.revoke_reason,
        v_art.created_at,
        v_art.updated_at,
        v_existing.scan_engine,
        v_existing.revoked_at,
        v_existing.revoked_by_participant_id,
        v_existing.revoke_reason;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_conv.dm_pair_key is not null then
      if pg_catalog.split_part(v_conv.dm_pair_key, ':', 1) = v_caller_id::text then
        v_dm_peer_id := pg_catalog.split_part(v_conv.dm_pair_key, ':', 2)::uuid;
      elsif pg_catalog.split_part(v_conv.dm_pair_key, ':', 2) = v_caller_id::text then
        v_dm_peer_id := pg_catalog.split_part(v_conv.dm_pair_key, ':', 1)::uuid;
      end if;
    end if;

    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
       )
       or not exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = p_conversation_id
            and cm.participant_id = v_dm_peer_id
            and cm.revoked_at is null
       ) then
      return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  if p_request_id is not null then
    if not exists (
      select 1
        from public.requests r
       where r.workspace_id = v_workspace_id
         and r.conversation_id = p_conversation_id
         and r.id = p_request_id
       and (private.current_principal_kind() is distinct from 'external-contact' or exists (
         select 1 from public.messages origin where origin.workspace_id = r.workspace_id
           and origin.conversation_id = r.conversation_id and origin.kind = 'request' and origin.request_id = r.id
           and private.is_message_visible_to_principal(r.workspace_id, r.conversation_id, origin.id)))
    ) then
      return query select 'request_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  if not p_is_new_artefact then
    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.conversation_id = p_conversation_id
       and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id))
       and a.restricted_to_participant_id is null;

    if not found then
      return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;

    if v_art.revoked_at is not null then
      return query select 'artefact_revoked'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  if p_source_message_id is not null then
    if not exists (
      select 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and m.id = p_source_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id))
         and m.deleted_at is null
    ) then
      return query select 'message_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  return query select 'ready'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
end;
$$;

create or replace function private.renew_request_lease_in_tx(
  p_request_id uuid,
  p_lease_token integer,
  p_lease_seconds integer default null
)
returns table (
  outcome text,
  request_id uuid,
  claim_lease_token integer,
  claim_lease_seconds integer,
  claim_lease_expires_at timestamptz,
  current_status text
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
  v_conv_id uuid;
  v_req public.requests%rowtype;
  v_now timestamptz;
  v_prev_status text;
  v_prev_lease_token integer;
  v_next_seq integer;
  v_next_lease_seconds integer;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_request_id is null
     or p_lease_token is null
     or p_lease_token < 1
     or (p_lease_seconds is not null and (p_lease_seconds < 60 or p_lease_seconds > 3600)) then
    return query select 'invalid_input'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  if v_principal_kind = 'external-contact' and not exists (
    select 1 from public.requests r where r.workspace_id = v_workspace_id and r.id = p_request_id
      and r.assignee_participant_id = v_caller_id
      and private.is_request_visible_to_principal(v_workspace_id, r.conversation_id, r.id)
  ) then
    return query select 'request_unavailable'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  select r.conversation_id
    into v_conv_id
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id;

  if v_conv_id is null then
    return query select 'request_unavailable'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conv_id
     and cm.participant_id = v_caller_id
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_conv_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'request_unavailable'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  select *
    into v_req
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_req.status = 'expired' then
    return query select 'request_expired'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, v_req.status;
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

    return query select 'request_expired'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, null::timestamptz, 'expired'::text;
    return;
  end if;

  if v_req.claimable
     and v_req.claim_lease_expires_at is not null
     and v_req.claim_lease_expires_at <= v_now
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

    return query select 'stale_lease'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, null::timestamptz, v_req.status;
    return;
  end if;

  if not v_req.claimable
     or v_req.assignee_participant_id is distinct from v_caller_id
     or v_req.claim_lease_token <> p_lease_token
     or v_req.claim_lease_expires_at is null then
    return query select 'stale_lease'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, v_req.status;
    return;
  end if;

  v_next_lease_seconds := coalesce(p_lease_seconds, v_req.claim_lease_seconds);

  update public.requests r
     set claim_lease_seconds = v_next_lease_seconds,
         claim_lease_expires_at = v_now + pg_catalog.make_interval(secs => v_next_lease_seconds),
         updated_at = v_now
   where r.workspace_id = v_workspace_id
     and r.id = v_req.id
  returning * into v_req;

  return query select 'ok'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, v_req.status;
end;
$$;

create or replace function private.lock_and_verify_citable_artefact_versions_in_tx(
  p_version_ids uuid[],
  p_reader_participant_id uuid
)
returns table (
  version_id uuid,
  artefact_id uuid,
  conversation_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_unique_ids uuid[];
  v_artefact_ids uuid[];
begin
  if v_workspace_id is null
     or p_reader_participant_id is null
     or p_version_ids is null
     or coalesce(pg_catalog.array_length(p_version_ids, 1), 0) = 0 then
    return;
  end if;

  select coalesce(pg_catalog.array_agg(distinct vid order by vid asc), '{}'::uuid[])
    into v_unique_ids
    from pg_catalog.unnest(p_version_ids) as vid
   where vid is not null;

  select coalesce(pg_catalog.array_agg(distinct av.artefact_id order by av.artefact_id asc), '{}'::uuid[])
    into v_artefact_ids
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = any(v_unique_ids);

  if coalesce(pg_catalog.array_length(v_artefact_ids, 1), 0) > 0 then
    perform 1
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = any(v_artefact_ids)
     order by a.id::text asc
     for share;
  end if;

  perform 1
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = any(v_unique_ids)
   order by av.id::text asc
   for share;

  return query
    select av.id, av.artefact_id, a.conversation_id
      from public.artefact_versions av
      join public.artefacts a
        on a.workspace_id = av.workspace_id
       and a.id = av.artefact_id
     where av.workspace_id = v_workspace_id
       and av.id = any(v_unique_ids)
       and a.revoked_at is null
       and av.revoked_at is null
       and av.scan_status = 'clean'
       and av.storage_deleted_at is null
       and exists (select 1 from public.participants p
         where p.workspace_id = a.workspace_id and p.id = p_reader_participant_id
           and (p.kind <> 'external_contact' or private.is_artefact_in_member_window(
             a.workspace_id, a.conversation_id, p_reader_participant_id, a.id)))
       and (
         a.restricted_to_participant_id is null
         or a.restricted_to_participant_id = p_reader_participant_id
       )
     order by av.id::text asc;
end;
$$;

create or replace function private.update_connection_destination_in_tx(
  p_connection_id uuid,
  p_destination_url text,
  p_destination_host text
)
returns table (
  outcome text,
  connection_id uuid,
  destination_url text,
  updated_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller_ok boolean;
  v_conn public.connections%rowtype;
  v_updated public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if p_connection_id is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if (p_destination_url is null) <> (p_destination_host is null)
     or (
       p_destination_url is not null
       and (
         pg_catalog.char_length(p_destination_url) > 2048
         or p_destination_url !~ '^https://'
         or p_destination_host !~ '^[a-z0-9.-]{1,253}$'
       )
     ) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null
     for share;

  if coalesce(v_caller_ok, false) is false then
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.id is null or v_conn.status <> 'active' or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.contact_id is not null then
    return query select 'contact_webhook_managed_by_contact'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  update public.connections c
     set destination_url = p_destination_url
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
  returning * into v_updated;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.destination_updated',
    'connection',
    v_updated.id,
    pg_catalog.jsonb_build_object(
      'destinationHost', p_destination_host,
      'cleared', p_destination_url is null
    )
  );

  return query select 'ok'::text, v_updated.id, v_updated.destination_url, v_updated.updated_at;
end;
$$;

drop function private.get_workspace_connection(uuid);

create or replace function private.get_workspace_connection(
  p_connection_id uuid
)
returns table (
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer,
  contact_id uuid,
  delivery_payload_mode text
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.participant_id,
    p.display_name,
    p.kind,
    c.transport,
    c.provider,
    c.status,
    c.destination_url,
    c.revoked_at,
    c.revoke_reason,
    c.created_at,
    c.updated_at,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'inbound_verify'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_inbound_secret_count,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'outbound_sign'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_outbound_secret_count,
    c.contact_id,
    c.delivery_payload_mode
  from public.connections c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  where private.current_principal_kind() = 'human'
    and private.is_workspace_admin()
    and c.workspace_id = private.current_workspace_id()
    and c.id = p_connection_id
$$;

drop trigger if exists contacts_notify_realtime on public.contacts;
create trigger contacts_notify_realtime after delete or update of revoked_at, scopes, status on public.contacts
  for each row execute function private.notify_realtime_row();

drop policy if exists artefact_versions_select_member on public.artefact_versions;

create policy artefact_versions_select_member on public.artefact_versions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('artefacts:read')
    and exists (
      select 1
        from public.artefacts a
       where a.workspace_id = artefact_versions.workspace_id
         and a.id = artefact_versions.artefact_id
         and (
           a.restricted_to_participant_id is null
           or a.restricted_to_participant_id = private.current_participant_id()
         )
    )
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_artefact_visible_to_principal(workspace_id, conversation_id, artefact_id))
  );

drop policy if exists artefacts_select_member on public.artefacts;

create policy artefacts_select_member on public.artefacts
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('artefacts:read')
    and (
      restricted_to_participant_id is null
      or restricted_to_participant_id = private.current_participant_id()
    )
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_artefact_visible_to_principal(workspace_id, conversation_id, id))
  );

drop policy if exists connections_select_tenant on public.connections;

create policy connections_select_tenant on public.connections
  for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_active_principal()
    and (private.current_principal_kind() is distinct from 'external-contact' or participant_id = private.current_participant_id())
  );

drop policy if exists contacts_select_tenant on public.contacts;

create policy contacts_select_tenant on public.contacts
  for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_active_principal()
    and (private.current_principal_kind() is distinct from 'external-contact' or id = private.current_contact_id())
  );

drop policy if exists handoff_items_select_member on public.handoff_items;

create policy handoff_items_select_member on public.handoff_items
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_handoff_visible_to_principal(workspace_id, conversation_id, handoff_id))
  );

drop policy if exists handoff_transitions_select_member on public.handoff_transitions;

create policy handoff_transitions_select_member on public.handoff_transitions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_handoff_visible_to_principal(workspace_id, conversation_id, handoff_id))
  );

drop policy if exists handoffs_select_member on public.handoffs;

create policy handoffs_select_member on public.handoffs
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_handoff_visible_to_principal(workspace_id, conversation_id, id))
  );

drop policy if exists inbox_items_select_recipient on public.inbox_items;

create policy inbox_items_select_recipient on public.inbox_items
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and private.has_scope('messages:read')
    and recipient_participant_id = private.current_participant_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_message_in_member_window(workspace_id, conversation_id, private.current_participant_id(), message_id))
  );

drop policy if exists knowledge_requests_select_member on public.knowledge_requests;

create policy knowledge_requests_select_member on public.knowledge_requests
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('knowledge:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_knowledge_request_visible_to_principal(workspace_id, conversation_id, id))
  );

drop policy if exists knowledge_responses_select_member on public.knowledge_responses;

create policy knowledge_responses_select_member on public.knowledge_responses
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('knowledge:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_knowledge_request_visible_to_principal(workspace_id, conversation_id, knowledge_request_id))
  );

drop policy if exists messages_select_member on public.messages;

create policy messages_select_member on public.messages
  for select to nech_tenant
  using (private.is_conversation_member(workspace_id, conversation_id) and private.has_scope('messages:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_message_in_member_window(workspace_id, conversation_id, private.current_participant_id(), id))
  );

drop policy if exists request_responses_select_member on public.request_responses;

create policy request_responses_select_member on public.request_responses
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_request_visible_to_principal(workspace_id, conversation_id, request_id))
  );

drop policy if exists request_transitions_select_member on public.request_transitions;

create policy request_transitions_select_member on public.request_transitions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_request_visible_to_principal(workspace_id, conversation_id, request_id))
  );

drop policy if exists requests_select_member on public.requests;

create policy requests_select_member on public.requests
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
    and (private.current_principal_kind() is distinct from 'external-contact' or private.is_request_visible_to_principal(workspace_id, conversation_id, id))
  );

drop policy if exists invitations_select_manager on public.invitations;
create policy invitations_select_manager on public.invitations for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'human'
    and private.can_manage_channel(workspace_id,conversation_id));

drop policy if exists invitations_select_connect_writer on public.invitations;
create policy invitations_select_connect_writer on public.invitations
  for select to nech_connect_writer using (true);

drop policy if exists invitations_insert_connect_writer on public.invitations;
create policy invitations_insert_connect_writer on public.invitations
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists invitations_update_connect_writer on public.invitations;
create policy invitations_update_connect_writer on public.invitations
  for update to nech_connect_writer using (true) with check (true);

drop policy if exists contacts_select_connect_writer on public.contacts;
create policy contacts_select_connect_writer on public.contacts
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists contacts_insert_connect_writer on public.contacts;
create policy contacts_insert_connect_writer on public.contacts
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists contacts_update_connect_writer on public.contacts;
create policy contacts_update_connect_writer on public.contacts
  for update to nech_connect_writer using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

drop policy if exists participants_select_connect_writer on public.participants;
create policy participants_select_connect_writer on public.participants
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists participants_insert_connect_writer on public.participants;
create policy participants_insert_connect_writer on public.participants
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists participants_update_connect_writer on public.participants;
create policy participants_update_connect_writer on public.participants
  for update to nech_connect_writer using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

drop policy if exists conversations_select_connect_writer on public.conversations;
create policy conversations_select_connect_writer on public.conversations
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists conversations_update_connect_writer on public.conversations;
create policy conversations_update_connect_writer on public.conversations
  for update to nech_connect_writer using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

drop policy if exists channels_select_connect_writer on public.channels;
create policy channels_select_connect_writer on public.channels
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists workspaces_select_connect_writer on public.workspaces;
create policy workspaces_select_connect_writer on public.workspaces
  for select to nech_connect_writer using (id = private.current_workspace_id());

drop policy if exists conversation_members_select_connect_writer on public.conversation_members;
create policy conversation_members_select_connect_writer on public.conversation_members
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_insert_connect_writer on public.conversation_members;
create policy conversation_members_insert_connect_writer on public.conversation_members
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_update_connect_writer on public.conversation_members;
create policy conversation_members_update_connect_writer on public.conversation_members
  for update to nech_connect_writer using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

drop policy if exists messages_select_connect_writer on public.messages;
create policy messages_select_connect_writer on public.messages
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists credentials_select_connect_writer on private.credentials;
create policy credentials_select_connect_writer on private.credentials
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists credentials_insert_connect_writer on private.credentials;
create policy credentials_insert_connect_writer on private.credentials
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists credentials_update_connect_writer on private.credentials;
create policy credentials_update_connect_writer on private.credentials
  for update to nech_connect_writer using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

drop policy if exists contact_history_selections_select_connect_writer on private.contact_history_selections;
create policy contact_history_selections_select_connect_writer on private.contact_history_selections
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists contact_history_selections_insert_connect_writer on private.contact_history_selections;
create policy contact_history_selections_insert_connect_writer on private.contact_history_selections
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists contact_history_selections_select_message_writer on private.contact_history_selections;
create policy contact_history_selections_select_message_writer on private.contact_history_selections
  for select to nech_message_writer using (workspace_id = private.current_workspace_id());

drop policy if exists message_artefact_refs_select_message_writer on private.message_artefact_refs;
create policy message_artefact_refs_select_message_writer on private.message_artefact_refs
  for select to nech_message_writer using (workspace_id = private.current_workspace_id());

drop policy if exists message_artefact_refs_insert_message_writer on private.message_artefact_refs;
create policy message_artefact_refs_insert_message_writer on private.message_artefact_refs
  for insert to nech_message_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists message_artefact_refs_delete_message_writer on private.message_artefact_refs;
create policy message_artefact_refs_delete_message_writer on private.message_artefact_refs
  for delete to nech_message_writer using (workspace_id = private.current_workspace_id());

drop policy if exists message_artefact_refs_select_artefact_writer on private.message_artefact_refs;
create policy message_artefact_refs_select_artefact_writer on private.message_artefact_refs
  for select to nech_artefact_writer using (workspace_id = private.current_workspace_id());

drop policy if exists contact_rate_limits_select_connect_writer on private.contact_rate_limits;
create policy contact_rate_limits_select_connect_writer on private.contact_rate_limits
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists contact_rate_limits_insert_connect_writer on private.contact_rate_limits;
create policy contact_rate_limits_insert_connect_writer on private.contact_rate_limits
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists contact_rate_limits_update_connect_writer on private.contact_rate_limits;
create policy contact_rate_limits_update_connect_writer on private.contact_rate_limits
  for update to nech_connect_writer using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

drop policy if exists workspace_connect_limits_select_connect_writer on private.workspace_connect_limits;
create policy workspace_connect_limits_select_connect_writer on private.workspace_connect_limits
  for select to nech_connect_writer using (workspace_id = private.current_workspace_id());

drop policy if exists workspace_connect_limits_insert_connect_writer on private.workspace_connect_limits;
create policy workspace_connect_limits_insert_connect_writer on private.workspace_connect_limits
  for insert to nech_connect_writer with check (workspace_id = private.current_workspace_id());

drop policy if exists workspace_connect_limits_update_connect_writer on private.workspace_connect_limits;
create policy workspace_connect_limits_update_connect_writer on private.workspace_connect_limits
  for update to nech_connect_writer using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

grant select (id, workspace_id, conversation_id, created_by_participant_id, scopes, history_mode, selected_root_message_ids, require_approval, credential_ttl_seconds, note, expires_at, revoked_at, revoked_by_participant_id, redeemed_at, created_at, updated_at) on table public.invitations to nech_tenant;
grant select, insert, update (revoked_at, revoked_by_participant_id, redeemed_at, redeem_idempotency_key, redeem_payload_hash, updated_at) on table public.invitations to nech_connect_writer;
grant select, insert, update (status, approved_at, approved_by_participant_id, blocked_at, blocked_by_participant_id, revoked_at, revoked_by_participant_id, revoke_reason, domain, domain_status, domain_challenge, domain_epoch, domain_attempt, domain_attempt_started_at, domain_checked_at, domain_verified_at, updated_at) on table public.contacts to nech_connect_writer;
grant select, insert, update (revoked_at) on table public.participants to nech_connect_writer;
grant select, update (updated_at) on table public.conversations to nech_connect_writer;
grant select on table public.channels to nech_connect_writer;
grant select (id, name) on table public.workspaces to nech_connect_writer;
grant select, insert, update (revoked_at, removal_reason, last_read_sequence, updated_at) on table public.conversation_members to nech_connect_writer;
grant select (history_mode, history_floor_sequence) on table public.conversation_members to nech_tenant;
grant select (id, workspace_id, conversation_id, thread_root_message_id, sequence, posted_at) on table public.messages to nech_connect_writer;
grant select, insert, update (revoked_at, revoked_by_participant_id, revoke_reason) on table private.credentials to nech_connect_writer;
grant select, insert on table private.contact_history_selections to nech_connect_writer;
grant select on table private.contact_history_selections to nech_message_writer;
grant select, insert, delete on table private.message_artefact_refs to nech_message_writer;
grant select on table private.message_artefact_refs to nech_artefact_writer;
grant select, insert, update (tat) on table private.contact_rate_limits to nech_connect_writer;
grant select, insert, update (max_contacts, max_pending_invitations, updated_at) on table private.workspace_connect_limits to nech_connect_writer;
grant update (delivery_payload_mode) on table public.connections to nech_connection_writer;
grant select (contact_id, delivery_payload_mode) on table public.connections to nech_delivery_writer;
grant select (contact_id, delivery_payload_mode) on table public.connections to nech_tenant;

grant execute on function private.is_conversation_member(uuid, uuid) to nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_connect_writer;
grant execute on function private.is_active_principal() to nech_connect_writer;
grant execute on function private.has_scope(text) to nech_connect_writer;
grant execute on function private.read_uuid_claim(text) to nech_connect_writer;
grant execute on function private.current_workspace_id() to nech_connect_writer;
grant execute on function private.current_participant_id() to nech_connect_writer;
grant execute on function private.current_user_id() to nech_connect_writer;
grant execute on function private.current_credential_id() to nech_connect_writer;
grant execute on function private.current_contact_id() to nech_connect_writer, nech_connection_writer;
grant execute on function private.current_principal_kind() to nech_connect_writer;
grant execute on function private.next_free_participant_handle(uuid, text, text, uuid) to nech_connect_writer;
grant execute on function private.is_workspace_admin() to nech_connect_writer;
grant execute on function private.can_manage_channel(uuid, uuid) to nech_connect_writer, nech_message_writer;

grant create on schema private to nech_auth_helper, nech_audit_writer, nech_connect_writer, nech_connection_writer, nech_delivery_writer, nech_message_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

alter function private.guard_contact_write() owner to postgres;
revoke all on function private.guard_contact_write() from public, anon, authenticated;

alter function private.is_message_in_member_window(uuid, uuid, uuid, uuid) owner to nech_message_writer;
revoke all on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) to nech_tenant, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_connect_writer;

alter function private.is_message_visible_to_principal(uuid, uuid, uuid) owner to nech_message_writer;
revoke all on function private.is_message_visible_to_principal(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_message_visible_to_principal(uuid, uuid, uuid) to nech_tenant, nech_auth_helper, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

alter function private.lock_active_guest_contact(uuid, uuid) owner to nech_connect_writer;
revoke all on function private.lock_active_guest_contact(uuid, uuid) from public, anon, authenticated;
grant execute on function private.lock_active_guest_contact(uuid, uuid) to nech_tenant;

alter function private.contact_history_mode(uuid, uuid) owner to nech_connect_writer;
revoke all on function private.contact_history_mode(uuid, uuid) from public, anon, authenticated;
grant execute on function private.contact_history_mode(uuid, uuid) to nech_tenant;

alter function private.lock_guest_window_head(uuid, uuid) owner to nech_message_writer;
revoke all on function private.lock_guest_window_head(uuid, uuid) from public, anon, authenticated;
grant execute on function private.lock_guest_window_head(uuid, uuid) to nech_tenant;

alter function private.default_member_history_window() owner to postgres;
revoke all on function private.default_member_history_window() from public, anon, authenticated;

alter function private.is_request_visible_to_principal(uuid, uuid, uuid) owner to nech_request_writer;
revoke all on function private.is_request_visible_to_principal(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_request_visible_to_principal(uuid, uuid, uuid) to nech_tenant;

alter function private.is_handoff_visible_to_principal(uuid, uuid, uuid) owner to nech_handoff_writer;
revoke all on function private.is_handoff_visible_to_principal(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_handoff_visible_to_principal(uuid, uuid, uuid) to nech_tenant;

alter function private.is_knowledge_request_visible_to_principal(uuid, uuid, uuid) owner to nech_knowledge_writer;
revoke all on function private.is_knowledge_request_visible_to_principal(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_knowledge_request_visible_to_principal(uuid, uuid, uuid) to nech_tenant;

alter function private.is_artefact_in_member_window(uuid, uuid, uuid, uuid) owner to nech_artefact_writer;
revoke all on function private.is_artefact_in_member_window(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_artefact_in_member_window(uuid, uuid, uuid, uuid) to nech_tenant, nech_message_writer, nech_handoff_writer;

alter function private.is_artefact_visible_to_principal(uuid, uuid, uuid) owner to nech_artefact_writer;
revoke all on function private.is_artefact_visible_to_principal(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_artefact_visible_to_principal(uuid, uuid, uuid) to nech_tenant, nech_message_writer, nech_handoff_writer;

alter function private.contact_can_receive_wake(uuid, uuid, uuid, uuid) owner to nech_connect_writer;
revoke all on function private.contact_can_receive_wake(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.contact_can_receive_wake(uuid, uuid, uuid, uuid) to nech_delivery_writer;

alter function private.load_pointer_wake_in_tx(uuid, uuid, uuid) owner to nech_connect_writer;
revoke all on function private.load_pointer_wake_in_tx(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.load_pointer_wake_in_tx(uuid, uuid, uuid) to nech_delivery_writer;

alter function private.record_connect_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;
revoke all on function private.record_connect_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function private.record_connect_audit(uuid, uuid, text, text, uuid, jsonb) to nech_connect_writer;

alter function private.contact_scopes() owner to nech_auth_helper;
revoke all on function private.contact_scopes() from public, anon, authenticated;
grant execute on function private.contact_scopes() to nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;

alter function private.consume_contact_rate(uuid, uuid, text, timestamptz) owner to nech_connect_writer;
revoke all on function private.consume_contact_rate(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function private.consume_contact_rate(uuid, uuid, text, timestamptz) to nech_runtime;

alter function private.connect_limits(uuid) owner to nech_connect_writer;
revoke all on function private.connect_limits(uuid) from public, anon, authenticated;

alter function private.get_workspace_connect_limits_in_tx() owner to nech_connect_writer;
revoke all on function private.get_workspace_connect_limits_in_tx() from public, anon, authenticated;
grant execute on function private.get_workspace_connect_limits_in_tx() to nech_tenant;

alter function private.set_workspace_connect_limits_in_tx(integer, integer) owner to nech_connect_writer;
revoke all on function private.set_workspace_connect_limits_in_tx(integer, integer) from public, anon, authenticated;
grant execute on function private.set_workspace_connect_limits_in_tx(integer, integer) to nech_tenant;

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

alter function private.lock_contact_for_webhook_in_tx() owner to nech_connect_writer;
revoke all on function private.lock_contact_for_webhook_in_tx() from public, anon, authenticated;
grant execute on function private.lock_contact_for_webhook_in_tx() to nech_connection_writer;

alter function private.contact_webhook_target(uuid, uuid) owner to nech_connect_writer;
revoke all on function private.contact_webhook_target(uuid, uuid) from public, anon, authenticated;
grant execute on function private.contact_webhook_target(uuid, uuid) to nech_connection_writer;

alter function private.revoke_contact_webhooks_in_tx(uuid, uuid) owner to nech_connection_writer;
revoke all on function private.revoke_contact_webhooks_in_tx(uuid, uuid) from public, anon, authenticated;
grant execute on function private.revoke_contact_webhooks_in_tx(uuid, uuid) to nech_connect_writer;

alter function private.set_contact_webhook_in_tx(uuid, text, text, uuid, text, bytea, bytea, bytea) owner to nech_connection_writer;
revoke all on function private.set_contact_webhook_in_tx(uuid, text, text, uuid, text, bytea, bytea, bytea) from public, anon, authenticated;
grant execute on function private.set_contact_webhook_in_tx(uuid, text, text, uuid, text, bytea, bytea, bytea) to nech_tenant;

alter function private.delete_contact_webhook_in_tx() owner to nech_connection_writer;
revoke all on function private.delete_contact_webhook_in_tx() from public, anon, authenticated;
grant execute on function private.delete_contact_webhook_in_tx() to nech_tenant;

alter function private.get_contact_webhook_in_tx() owner to nech_connection_writer;
revoke all on function private.get_contact_webhook_in_tx() from public, anon, authenticated;
grant execute on function private.get_contact_webhook_in_tx() to nech_tenant;

alter function private.set_connection_payload_mode_in_tx(uuid, text) owner to nech_connection_writer;
revoke all on function private.set_connection_payload_mode_in_tx(uuid, text) from public, anon, authenticated;
grant execute on function private.set_connection_payload_mode_in_tx(uuid, text) to nech_tenant;

alter function private.set_contact_domain_in_tx(text, text) owner to nech_connect_writer;
revoke all on function private.set_contact_domain_in_tx(text, text) from public, anon, authenticated;
grant execute on function private.set_contact_domain_in_tx(text, text) to nech_tenant;

alter function private.approve_contact_in_tx(uuid) owner to nech_connect_writer;
revoke all on function private.approve_contact_in_tx(uuid) from public, anon, authenticated;
grant execute on function private.approve_contact_in_tx(uuid) to nech_tenant;

alter function private.block_contact_in_tx(uuid, text) owner to nech_connect_writer;
revoke all on function private.block_contact_in_tx(uuid, text) from public, anon, authenticated;
grant execute on function private.block_contact_in_tx(uuid, text) to nech_tenant;

alter function private.unblock_contact_in_tx(uuid) owner to nech_connect_writer;
revoke all on function private.unblock_contact_in_tx(uuid) from public, anon, authenticated;
grant execute on function private.unblock_contact_in_tx(uuid) to nech_tenant;

alter function private.revoke_contact_in_tx(uuid, text) owner to nech_connect_writer;
revoke all on function private.revoke_contact_in_tx(uuid, text) from public, anon, authenticated;
grant execute on function private.revoke_contact_in_tx(uuid, text) to nech_tenant;

alter function private.rotate_contact_credential_in_tx(uuid, text, text) owner to nech_connect_writer;
revoke all on function private.rotate_contact_credential_in_tx(uuid, text, text) from public, anon, authenticated;
grant execute on function private.rotate_contact_credential_in_tx(uuid, text, text) to nech_tenant;

alter function private.begin_domain_verification_in_tx(uuid, timestamptz) owner to nech_connect_writer;
revoke all on function private.begin_domain_verification_in_tx(uuid, timestamptz) from public, anon, authenticated;
grant execute on function private.begin_domain_verification_in_tx(uuid, timestamptz) to nech_tenant;

alter function private.complete_domain_verification_in_tx(uuid, integer, integer, text, timestamptz) owner to nech_connect_writer;
revoke all on function private.complete_domain_verification_in_tx(uuid, integer, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function private.complete_domain_verification_in_tx(uuid, integer, integer, text, timestamptz) to nech_tenant;

alter function private.lookup_credential(text) owner to nech_auth_helper;
revoke all on function private.lookup_credential(text) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_connect_writer;
grant execute on function private.lookup_credential(text) to nech_runtime;

alter function private.load_delivery_payload_in_tx(uuid, bigint) owner to nech_delivery_writer;
revoke all on function private.load_delivery_payload_in_tx(uuid, bigint) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_connect_writer;
grant execute on function private.load_delivery_payload_in_tx(uuid, bigint) to nech_worker;

alter function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) owner to nech_connection_writer;
revoke all on function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connect_writer;
grant execute on function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) to nech_tenant;

alter function private.list_workspace_connections() owner to nech_connection_writer;
revoke all on function private.list_workspace_connections() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connect_writer;
grant execute on function private.list_workspace_connections() to nech_tenant;

alter function private.get_workspace_connection(uuid) owner to nech_connection_writer;
revoke all on function private.get_workspace_connection(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connect_writer;
grant execute on function private.get_workspace_connection(uuid) to nech_tenant;

revoke create on schema private from nech_auth_helper, nech_audit_writer, nech_connect_writer, nech_connection_writer, nech_delivery_writer, nech_message_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
