do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'nech_adapter_writer') then
    create role nech_adapter_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;

revoke nech_adapter_writer from nech_runtime;
revoke nech_adapter_writer from nech_worker_runtime;
grant nech_adapter_writer to postgres with inherit true, set true;
grant usage on schema public, private, util to nech_adapter_writer;

create table if not exists public.adapters (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  kind text not null,
  status text not null default 'active',
  display_name text not null,
  email_from text,
  email_reply_domain text,
  telegram_bot_username text,
  version integer not null default 1,
  created_by_participant_id uuid not null,
  updated_by_participant_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  disabled_at timestamptz,
  constraint adapters_workspace_id_id_key unique (workspace_id, id),
  constraint adapters_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint adapters_created_by_fkey foreign key (workspace_id, created_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  constraint adapters_updated_by_fkey foreign key (workspace_id, updated_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  constraint adapters_kind_check check (kind in ('email','telegram')),
  constraint adapters_status_check check (status in ('active','disabled')),
  constraint adapters_display_name_check check (char_length(display_name) between 1 and 80),
  constraint adapters_version_check check (version >= 1),
  constraint adapters_disabled_at_check check ((status = 'disabled') = (disabled_at is not null)),
  constraint adapters_email_from_check check (email_from is null or email_from ~ '^[^@\s<>]{1,64}@[a-z0-9.-]{1,190}$'),
  constraint adapters_email_reply_domain_check check (email_reply_domain is null or (char_length(email_reply_domain) <= 253
    and email_reply_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$')),
  constraint adapters_telegram_bot_username_check check (telegram_bot_username is null
    or telegram_bot_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  constraint adapters_kind_shape_check check (
    (kind = 'email' and email_from is not null and email_reply_domain is not null and telegram_bot_username is null)
    or (kind = 'telegram' and telegram_bot_username is not null and email_from is null and email_reply_domain is null)
  )
);

create unique index if not exists adapters_active_kind_key on public.adapters (workspace_id, kind) where status = 'active';

create table if not exists public.adapter_bindings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  adapter_id uuid not null,
  participant_id uuid not null,
  kind text not null,
  email_address text,
  telegram_user_id bigint,
  telegram_chat_id bigint,
  notifications_enabled boolean not null default true,
  status text not null default 'active',
  revoked_at timestamptz,
  revoked_by_participant_id uuid,
  verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint adapter_bindings_workspace_id_id_key unique (workspace_id, id),
  constraint adapter_bindings_adapter_fkey foreign key (workspace_id, adapter_id)
    references public.adapters (workspace_id, id) on delete cascade,
  constraint adapter_bindings_participant_fkey foreign key (workspace_id, participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint adapter_bindings_revoked_by_fkey foreign key (workspace_id, revoked_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  constraint adapter_bindings_kind_check check (kind in ('email','telegram')),
  constraint adapter_bindings_status_check check (status in ('active','revoked')),
  constraint adapter_bindings_revoked_at_check check ((status = 'revoked') = (revoked_at is not null)),
  constraint adapter_bindings_email_address_check check (email_address is null
    or (email_address = lower(email_address) and email_address ~ '^[^@\s<>]{1,64}@[a-z0-9.-]{1,190}$')),
  constraint adapter_bindings_telegram_ids_check check ((telegram_user_id is null or telegram_user_id > 0)
    and (telegram_chat_id is null or telegram_chat_id <> 0)),
  constraint adapter_bindings_kind_shape_check check (
    (kind = 'email' and email_address is not null and telegram_user_id is null and telegram_chat_id is null)
    or (kind = 'telegram' and email_address is null and telegram_user_id is not null and telegram_chat_id is not null)
  )
);

create unique index if not exists adapter_bindings_active_email_key on public.adapter_bindings (adapter_id, email_address)
  where status = 'active';
create unique index if not exists adapter_bindings_active_telegram_key on public.adapter_bindings (adapter_id, telegram_user_id)
  where status = 'active';
create unique index if not exists adapter_bindings_active_participant_key on public.adapter_bindings (adapter_id, participant_id)
  where status = 'active';
create index if not exists adapter_bindings_participant_idx on public.adapter_bindings (workspace_id, participant_id)
  where status = 'active';

create table if not exists private.adapter_credentials (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  adapter_id uuid not null,
  purpose text not null,
  version integer not null,
  key_id text not null,
  iv bytea not null,
  ciphertext bytea not null,
  auth_tag bytea not null,
  revoked_at timestamptz,
  created_by_participant_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint adapter_credentials_version_key unique (workspace_id, adapter_id, purpose, version),
  constraint adapter_credentials_adapter_fkey foreign key (workspace_id, adapter_id)
    references public.adapters (workspace_id, id) on delete cascade,
  constraint adapter_credentials_created_by_fkey foreign key (workspace_id, created_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  constraint adapter_credentials_purpose_check check (purpose in
    ('resend_api_key','resend_webhook_secret','telegram_bot_token','telegram_secret_token','reply_token_key')),
  constraint adapter_credentials_version_check check (version >= 1),
  constraint adapter_credentials_key_id_check check (key_id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  constraint adapter_credentials_iv_check check (octet_length(iv) = 12),
  constraint adapter_credentials_ciphertext_check check (octet_length(ciphertext) between 16 and 512),
  constraint adapter_credentials_auth_tag_check check (octet_length(auth_tag) = 16)
);

create unique index if not exists adapter_credentials_current_key on private.adapter_credentials (adapter_id, purpose)
  where revoked_at is null;

create table if not exists private.adapter_link_codes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  adapter_id uuid not null,
  participant_id uuid not null,
  code_sha256 text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_binding_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  constraint adapter_link_codes_code_key unique (code_sha256),
  constraint adapter_link_codes_adapter_fkey foreign key (workspace_id, adapter_id)
    references public.adapters (workspace_id, id) on delete cascade,
  constraint adapter_link_codes_participant_fkey foreign key (workspace_id, participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint adapter_link_codes_binding_fkey foreign key (workspace_id, consumed_binding_id)
    references public.adapter_bindings (workspace_id, id) on delete cascade,
  constraint adapter_link_codes_code_check check (code_sha256 ~ '^[0-9a-f]{64}$'),
  constraint adapter_link_codes_expiry_check check (expires_at > created_at and expires_at <= created_at + interval '10 minutes'),
  constraint adapter_link_codes_consumed_check check ((consumed_at is null) = (consumed_binding_id is null))
);

create table if not exists private.adapter_replays (
  workspace_id uuid not null,
  adapter_id uuid not null,
  event_id text not null,
  received_at timestamptz not null default clock_timestamp(),
  constraint adapter_replays_pkey primary key (workspace_id, adapter_id, event_id),
  constraint adapter_replays_adapter_fkey foreign key (workspace_id, adapter_id)
    references public.adapters (workspace_id, id) on delete cascade,
  constraint adapter_replays_event_id_check check (char_length(event_id) between 1 and 240)
);

create table if not exists public.adapter_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  adapter_id uuid not null,
  binding_id uuid not null,
  participant_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  outbox_id uuid not null,
  approval_id uuid,
  purpose text not null,
  status text not null default 'pending',
  attempt integer not null default 0,
  lease_token bigint not null default 0,
  lease_expires_at timestamptz,
  next_attempt_at timestamptz not null,
  expires_at timestamptz not null,
  last_failure_code text,
  dead_letter_reason text,
  provider_message_id text,
  provider_chat_id bigint,
  sent_at timestamptz,
  frozen_email_body text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint adapter_deliveries_workspace_id_id_key unique (workspace_id, id),
  constraint adapter_deliveries_binding_message_key unique (workspace_id, binding_id, message_id),
  constraint adapter_deliveries_adapter_fkey foreign key (workspace_id, adapter_id)
    references public.adapters (workspace_id, id) on delete cascade,
  constraint adapter_deliveries_binding_fkey foreign key (workspace_id, binding_id)
    references public.adapter_bindings (workspace_id, id) on delete cascade,
  constraint adapter_deliveries_participant_fkey foreign key (workspace_id, participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint adapter_deliveries_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade,
  constraint adapter_deliveries_message_fkey foreign key (workspace_id, conversation_id, message_id)
    references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint adapter_deliveries_outbox_fkey foreign key (workspace_id, outbox_id, message_id)
    references public.outbox_events (workspace_id, id, message_id) on delete cascade,
  constraint adapter_deliveries_approval_fkey foreign key (workspace_id, conversation_id, approval_id)
    references public.approvals (workspace_id, conversation_id, id) on delete cascade,
  constraint adapter_deliveries_purpose_check check (purpose in ('message','approval_request')),
  constraint adapter_deliveries_purpose_approval_check check ((purpose = 'approval_request') = (approval_id is not null)),
  constraint adapter_deliveries_status_check check (status in ('pending','leased','sent','dead_letter')),
  constraint adapter_deliveries_attempt_check check (attempt between 0 and 8),
  constraint adapter_deliveries_lease_token_check check (lease_token >= 0),
  constraint adapter_deliveries_lease_check check ((status = 'leased') = (lease_expires_at is not null)),
  constraint adapter_deliveries_dead_reason_check check ((status = 'dead_letter') = (dead_letter_reason is not null)),
  constraint adapter_deliveries_sent_check check ((status = 'sent') = (sent_at is not null)),
  constraint adapter_deliveries_provider_check check (
    (provider_message_id is null or (status = 'sent' and char_length(provider_message_id) between 1 and 200))
    and (provider_chat_id is null or provider_message_id is not null)
  ),
  constraint adapter_deliveries_dead_reason_code_check check (dead_letter_reason is null or dead_letter_reason in (
    'HTTP_4XX','HTTP_UNEXPECTED_STATUS','RESPONSE_TOO_LARGE','PAYLOAD_TOO_LARGE','MISSING_SECRET','SECRET_UNREADABLE',
    'TARGET_REVOKED','MESSAGE_DELETED','MAX_ATTEMPTS','TTL_EXPIRED'))
);

create unique index if not exists adapter_deliveries_provider_message_key
  on public.adapter_deliveries (adapter_id, provider_chat_id, provider_message_id) where provider_message_id is not null;
create index if not exists adapter_deliveries_due_idx on public.adapter_deliveries (next_attempt_at) where status = 'pending';
create index if not exists adapter_deliveries_lease_idx on public.adapter_deliveries (lease_expires_at) where status = 'leased';

create table if not exists private.adapter_delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  adapter_delivery_id uuid not null,
  lease_token bigint not null,
  outcome text not null,
  failure_code text,
  http_status integer,
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  constraint adapter_delivery_attempts_lease_key unique (workspace_id, adapter_delivery_id, lease_token),
  constraint adapter_delivery_attempts_delivery_fkey foreign key (workspace_id, adapter_delivery_id)
    references public.adapter_deliveries (workspace_id, id) on delete cascade,
  constraint adapter_delivery_attempts_lease_token_check check (lease_token >= 1),
  constraint adapter_delivery_attempts_outcome_check check (outcome in ('sent','retry','dead_letter')),
  constraint adapter_delivery_attempts_http_status_check check (http_status is null or http_status between 100 and 599)
);

alter table public.adapter_deliveries add column if not exists frozen_email_body text;
alter table public.adapter_deliveries drop constraint if exists adapter_deliveries_frozen_body_check;
alter table public.adapter_deliveries add constraint adapter_deliveries_frozen_body_check check (
  frozen_email_body is null or (status in ('pending','leased') and octet_length(frozen_email_body) between 2 and 524288));

alter table public.adapter_deliveries drop constraint if exists adapter_deliveries_dead_reason_code_check;
alter table public.adapter_deliveries add constraint adapter_deliveries_dead_reason_code_check check (
  dead_letter_reason is null or dead_letter_reason in (
    'HTTP_4XX','HTTP_UNEXPECTED_STATUS','RESPONSE_TOO_LARGE','PAYLOAD_TOO_LARGE','MISSING_SECRET','SECRET_UNREADABLE',
    'TARGET_REVOKED','MESSAGE_DELETED','MAX_ATTEMPTS','TTL_EXPIRED'));

alter table public.adapter_deliveries drop constraint if exists adapter_deliveries_failure_code_check;
alter table public.adapter_deliveries add constraint adapter_deliveries_failure_code_check check (last_failure_code is null or last_failure_code in (
    'HTTP_408','HTTP_409','HTTP_429','HTTP_5XX','DNS_FAILURE','TIMEOUT','TRANSPORT_ERROR','HTTP_4XX','HTTP_UNEXPECTED_STATUS',
    'RESPONSE_TOO_LARGE','PAYLOAD_TOO_LARGE','MISSING_SECRET','SECRET_UNREADABLE','TARGET_REVOKED','MESSAGE_DELETED',
    'MAX_ATTEMPTS','TTL_EXPIRED','LEASE_EXPIRED'));

alter table private.adapter_delivery_attempts drop constraint if exists adapter_delivery_attempts_code_check;
alter table private.adapter_delivery_attempts add constraint adapter_delivery_attempts_code_check check (failure_code is null or failure_code in (
    'HTTP_408','HTTP_409','HTTP_429','HTTP_5XX','DNS_FAILURE','TIMEOUT','TRANSPORT_ERROR','HTTP_4XX','HTTP_UNEXPECTED_STATUS',
    'RESPONSE_TOO_LARGE','PAYLOAD_TOO_LARGE','MISSING_SECRET','SECRET_UNREADABLE','TARGET_REVOKED','MESSAGE_DELETED',
    'MAX_ATTEMPTS','TTL_EXPIRED','LEASE_EXPIRED'));

alter table public.adapters enable row level security;
alter table public.adapters force row level security;
alter table public.adapter_bindings enable row level security;
alter table public.adapter_bindings force row level security;
alter table public.adapter_deliveries enable row level security;
alter table public.adapter_deliveries force row level security;
alter table private.adapter_credentials enable row level security;
alter table private.adapter_credentials force row level security;
alter table private.adapter_link_codes enable row level security;
alter table private.adapter_link_codes force row level security;
alter table private.adapter_replays enable row level security;
alter table private.adapter_replays force row level security;
alter table private.adapter_delivery_attempts enable row level security;
alter table private.adapter_delivery_attempts force row level security;

create or replace function private.current_adapter_delivery_id()
returns uuid language sql stable set search_path = '' as $$
  select private.read_uuid_claim('nech.adapter_delivery_id')
$$;

create or replace function private.current_auth_mode()
returns text language sql stable set search_path = '' as $$
  select case when private.current_principal_kind() = 'human' then
    case
      when pg_catalog.current_setting('nech.auth_mode', true) = 'adapter' then 'adapter'
      when coalesce(pg_catalog.current_setting('nech.auth_mode', true), '') in ('', 'supabase-jwt', 'human-jwt') then 'jwt'
    end
  end
$$;

revoke all on table public.adapters from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select on table public.adapters to nech_tenant;
drop policy if exists adapters_select_member on public.adapters;
create policy adapters_select_member on public.adapters for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'human'
    and private.is_active_principal());

grant select, insert, update on table public.adapters to nech_adapter_writer;
drop policy if exists adapters_select_adapter_writer on public.adapters;
create policy adapters_select_adapter_writer on public.adapters for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

drop policy if exists adapters_insert_adapter_writer on public.adapters;
create policy adapters_insert_adapter_writer on public.adapters for insert to nech_adapter_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists adapters_update_adapter_writer on public.adapters;
create policy adapters_update_adapter_writer on public.adapters for update to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

revoke all on table public.adapter_bindings from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select on table public.adapter_bindings to nech_tenant;
drop policy if exists adapter_bindings_select_member on public.adapter_bindings;
create policy adapter_bindings_select_member on public.adapter_bindings for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_active_principal()
    and (participant_id = private.current_participant_id() or private.is_workspace_admin()));

grant select, insert on table public.adapter_bindings to nech_adapter_writer;
drop policy if exists adapter_bindings_select_adapter_writer on public.adapter_bindings;
create policy adapter_bindings_select_adapter_writer on public.adapter_bindings for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

drop policy if exists adapter_bindings_insert_adapter_writer on public.adapter_bindings;
create policy adapter_bindings_insert_adapter_writer on public.adapter_bindings for insert to nech_adapter_writer
  with check (workspace_id = private.current_workspace_id());

grant update (status, revoked_at, revoked_by_participant_id, notifications_enabled, updated_at) on table public.adapter_bindings to nech_adapter_writer;
drop policy if exists adapter_bindings_update_adapter_writer on public.adapter_bindings;
create policy adapter_bindings_update_adapter_writer on public.adapter_bindings for update to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

revoke all on table public.adapter_deliveries from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select (id, workspace_id, adapter_id, binding_id, participant_id, conversation_id, message_id, outbox_id, approval_id, purpose, status, attempt, lease_token, lease_expires_at, next_attempt_at, expires_at, last_failure_code, dead_letter_reason, provider_message_id, provider_chat_id, sent_at, created_at, updated_at) on table public.adapter_deliveries to nech_tenant;
drop policy if exists adapter_deliveries_select_member on public.adapter_deliveries;
create policy adapter_deliveries_select_member on public.adapter_deliveries for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_workspace_admin());

grant select (id, workspace_id, adapter_id, binding_id, participant_id, conversation_id, message_id, outbox_id, approval_id, purpose, status, attempt, lease_token, lease_expires_at, next_attempt_at, expires_at, last_failure_code, dead_letter_reason, provider_message_id, provider_chat_id, sent_at, created_at, updated_at) on table public.adapter_deliveries to nech_worker;
drop policy if exists adapter_deliveries_select_worker on public.adapter_deliveries;
create policy adapter_deliveries_select_worker on public.adapter_deliveries for select to nech_worker
  using (private.current_principal_kind() = 'worker' and workspace_id = private.current_workspace_id()
    and id = private.current_adapter_delivery_id());

grant select, insert on table public.adapter_deliveries to nech_adapter_writer;
drop policy if exists adapter_deliveries_select_adapter_writer on public.adapter_deliveries;
create policy adapter_deliveries_select_adapter_writer on public.adapter_deliveries for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

drop policy if exists adapter_deliveries_insert_adapter_writer on public.adapter_deliveries;
create policy adapter_deliveries_insert_adapter_writer on public.adapter_deliveries for insert to nech_adapter_writer
  with check (workspace_id = private.current_workspace_id());

grant update (status, attempt, lease_token, lease_expires_at, next_attempt_at, last_failure_code, dead_letter_reason, provider_message_id, provider_chat_id, sent_at, updated_at, frozen_email_body) on table public.adapter_deliveries to nech_adapter_writer;
drop policy if exists adapter_deliveries_update_adapter_writer on public.adapter_deliveries;
create policy adapter_deliveries_update_adapter_writer on public.adapter_deliveries for update to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

revoke all on table private.adapter_credentials from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select, insert on table private.adapter_credentials to nech_adapter_writer;
drop policy if exists adapter_credentials_select_adapter_writer on private.adapter_credentials;
create policy adapter_credentials_select_adapter_writer on private.adapter_credentials for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

drop policy if exists adapter_credentials_insert_adapter_writer on private.adapter_credentials;
create policy adapter_credentials_insert_adapter_writer on private.adapter_credentials for insert to nech_adapter_writer
  with check (workspace_id = private.current_workspace_id());

grant update (revoked_at, key_id, iv, ciphertext, auth_tag) on table private.adapter_credentials to nech_adapter_writer;
drop policy if exists adapter_credentials_update_adapter_writer on private.adapter_credentials;
create policy adapter_credentials_update_adapter_writer on private.adapter_credentials for update to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

revoke all on table private.adapter_link_codes from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select, insert on table private.adapter_link_codes to nech_adapter_writer;
drop policy if exists adapter_link_codes_select_adapter_writer on private.adapter_link_codes;
create policy adapter_link_codes_select_adapter_writer on private.adapter_link_codes for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists adapter_link_codes_insert_adapter_writer on private.adapter_link_codes;
create policy adapter_link_codes_insert_adapter_writer on private.adapter_link_codes for insert to nech_adapter_writer
  with check (workspace_id = private.current_workspace_id());

grant update (consumed_at, consumed_binding_id) on table private.adapter_link_codes to nech_adapter_writer;
drop policy if exists adapter_link_codes_update_adapter_writer on private.adapter_link_codes;
create policy adapter_link_codes_update_adapter_writer on private.adapter_link_codes for update to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

revoke all on table private.adapter_replays from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select, insert on table private.adapter_replays to nech_adapter_writer;
drop policy if exists adapter_replays_select_adapter_writer on private.adapter_replays;
create policy adapter_replays_select_adapter_writer on private.adapter_replays for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists adapter_replays_insert_adapter_writer on private.adapter_replays;
create policy adapter_replays_insert_adapter_writer on private.adapter_replays for insert to nech_adapter_writer
  with check (workspace_id = private.current_workspace_id());

revoke all on table private.adapter_delivery_attempts from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select, insert on table private.adapter_delivery_attempts to nech_adapter_writer;
drop policy if exists adapter_delivery_attempts_select_adapter_writer on private.adapter_delivery_attempts;
create policy adapter_delivery_attempts_select_adapter_writer on private.adapter_delivery_attempts for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists adapter_delivery_attempts_insert_adapter_writer on private.adapter_delivery_attempts;
create policy adapter_delivery_attempts_insert_adapter_writer on private.adapter_delivery_attempts for insert to nech_adapter_writer
  with check (workspace_id = private.current_workspace_id());

grant select (id, workspace_id, kind, role, user_id, display_name, revoked_at) on table public.participants to nech_adapter_writer;
drop policy if exists participants_select_adapter_writer on public.participants;
create policy participants_select_adapter_writer on public.participants for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

grant select (workspace_id, conversation_id, participant_id, revoked_at) on table public.conversation_members to nech_adapter_writer;
drop policy if exists conversation_members_select_adapter_writer on public.conversation_members;
create policy conversation_members_select_adapter_writer on public.conversation_members for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

grant select (id, workspace_id, kind) on table public.conversations to nech_adapter_writer;
drop policy if exists conversations_select_adapter_writer on public.conversations;
create policy conversations_select_adapter_writer on public.conversations for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

grant select (workspace_id, conversation_id, slug, name) on table public.channels to nech_adapter_writer;
drop policy if exists channels_select_adapter_writer on public.channels;
create policy channels_select_adapter_writer on public.channels for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

grant select (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, blocks, kind, request_id, causation_id, thread_root_message_id, deleted_at, approval_id, policy_request_id) on table public.messages to nech_adapter_writer;
drop policy if exists messages_select_adapter_writer on public.messages;
create policy messages_select_adapter_writer on public.messages for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

grant select (id, workspace_id, conversation_id, message_id, status, created_at, payload_mode_override) on table public.outbox_events to nech_adapter_writer;
drop policy if exists outbox_events_select_adapter_writer on public.outbox_events;
create policy outbox_events_select_adapter_writer on public.outbox_events for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.outbox_events to nech_adapter_writer;
drop policy if exists outbox_events_update_adapter_writer on public.outbox_events;
create policy outbox_events_update_adapter_writer on public.outbox_events for update to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select (id, workspace_id, conversation_id, required_approver_participant_id, action, reason, consequences, parameters_sha256, status, expires_at) on table public.approvals to nech_adapter_writer;
drop policy if exists approvals_select_adapter_writer on public.approvals;
create policy approvals_select_adapter_writer on public.approvals for select to nech_adapter_writer
  using (workspace_id = private.current_workspace_id());

grant select (transport, provider) on table public.connections to nech_delivery_writer;

create or replace function private.adapter_binding_is_active(p_ws uuid, p_participant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_ws is not null and p_participant is not null and exists (
    select 1 from public.adapter_bindings ab
      join public.adapters a on a.workspace_id = ab.workspace_id and a.id = ab.adapter_id
     where ab.workspace_id = p_ws and ab.participant_id = p_participant and ab.status = 'active' and ab.revoked_at is null
       and a.status = 'active')
$$;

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
      and v_participant_user_id = v_user_id
      and (private.current_auth_mode() is not distinct from 'jwt'
        or (private.current_auth_mode() is not distinct from 'adapter'
          and private.adapter_binding_is_active(v_workspace_id, v_participant_id)));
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
    return private.current_auth_mode() is not distinct from 'jwt'
      or (private.current_auth_mode() is not distinct from 'adapter'
        and p_required_scope = any(array['messages:read','messages:send','approvals:read','approvals:write']::text[]));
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

create or replace function private.is_workspace_admin()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.current_principal_kind() = 'human'
    and private.current_auth_mode() is not distinct from 'jwt'
    and private.is_active_principal()
    and exists (
      select 1
        from public.participants p
       where p.workspace_id = private.current_workspace_id()
         and p.id = private.current_participant_id()
         and p.kind = 'human'
         and p.role in ('owner', 'admin')
         and p.revoked_at is null
    )
$$;

create or replace function private.is_workspace_owner()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.current_principal_kind() = 'human'
    and private.current_auth_mode() is not distinct from 'jwt'
    and private.is_active_principal()
    and exists (
      select 1
        from public.participants p
       where p.workspace_id = private.current_workspace_id()
         and p.id = private.current_participant_id()
         and p.kind = 'human'
         and p.role = 'owner'
         and p.revoked_at is null
    )
$$;

create or replace function private.set_adapter_in_tx(p_adapter_id uuid, p_kind text, p_expected_version integer, p_settings jsonb)
returns table (outcome text, adapter_id uuid, version integer)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  prior public.adapters%rowtype;
  v_now timestamptz := clock_timestamp();
  v_status text := p_settings->>'status';
  v_display text := btrim(p_settings->>'displayName');
  v_from text := lower(btrim(p_settings->>'emailFrom'));
  v_domain text := lower(btrim(p_settings->>'emailReplyDomain'));
  v_bot text := btrim(p_settings->>'telegramBotUsername');
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin() then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_kind is null or p_kind not in ('email','telegram') or p_expected_version is null or p_expected_version < 0
     or jsonb_typeof(p_settings) is distinct from 'object'
     or p_settings - array['displayName','status','emailFrom','emailReplyDomain','telegramBotUsername'] <> '{}'
     or (v_status is not null and v_status not in ('active','disabled'))
     or (p_kind = 'email' and v_bot is not null) or (p_kind = 'telegram' and (v_from is not null or v_domain is not null)) then
    outcome := 'invalid_input'; return next; return;
  end if;
  if p_adapter_id is null then
    if p_expected_version <> 0 then outcome := 'conflict'; return next; return; end if;
    insert into public.adapters as a (workspace_id, kind, status, display_name, email_from, email_reply_domain,
      telegram_bot_username, created_by_participant_id, updated_by_participant_id, created_at, updated_at, disabled_at)
    values (w, p_kind, coalesce(v_status,'active'), v_display, v_from, v_domain, v_bot, actor, actor, v_now, v_now,
      case when v_status = 'disabled' then v_now end)
    returning a.id, a.version into adapter_id, version;
    outcome := 'ok'; return next; return;
  end if;
  select * into prior from public.adapters a where a.workspace_id = w and a.id = p_adapter_id for no key update;
  if not found then outcome := 'not_found'; return next; return; end if;
  if prior.kind <> p_kind then outcome := 'invalid_input'; return next; return; end if;
  if prior.version <> p_expected_version then outcome := 'conflict'; return next; return; end if;
  update public.adapters a set version = prior.version + 1, updated_by_participant_id = actor, updated_at = v_now,
    display_name = coalesce(v_display, prior.display_name),
    email_from = coalesce(v_from, prior.email_from),
    email_reply_domain = coalesce(v_domain, prior.email_reply_domain),
    telegram_bot_username = coalesce(v_bot, prior.telegram_bot_username),
    status = coalesce(v_status, prior.status),
    disabled_at = case coalesce(v_status, prior.status) when 'disabled' then coalesce(prior.disabled_at, v_now) end
    where a.workspace_id = w and a.id = prior.id
    returning a.id, a.version into adapter_id, version;
  outcome := 'ok'; return next;
exception
  when unique_violation then outcome := 'conflict'; adapter_id := null; version := null; return next;
  when foreign_key_violation then outcome := 'not_found'; adapter_id := null; version := null; return next;
  when check_violation or not_null_violation or invalid_text_representation then
    outcome := 'invalid_input'; adapter_id := null; version := null; return next;
end $$;

create or replace function private.read_adapter_credential_for_reseal(p_secret_id uuid)
returns table (outcome text, secret_id uuid, workspace_id uuid, adapter_id uuid, purpose text, version integer,
  key_id text, iv bytea, ciphertext bytea, auth_tag bytea)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
begin
  if w is null or private.is_workspace_admin() is not true then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_secret_id is null then outcome := 'invalid_input'; return next; return; end if;
  return query select 'ok'::text, c.id, c.workspace_id, c.adapter_id, c.purpose, c.version,
      c.key_id, c.iv, c.ciphertext, c.auth_tag
    from private.adapter_credentials c
   where c.workspace_id = w and c.id = p_secret_id and c.revoked_at is null;
  if not found then outcome := 'secret_unavailable'; return next; end if;
end $$;

create or replace function private.reseal_adapter_credential_in_tx(p_secret_id uuid, p_expected_key_id text,
  p_new_key_id text, p_new_iv bytea, p_new_ciphertext bytea, p_new_auth_tag bytea)
returns table (outcome text, secret_id uuid, key_id text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  credential private.adapter_credentials%rowtype;
begin
  if w is null or private.is_workspace_admin() is not true then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_secret_id is null or p_expected_key_id is null or p_new_key_id is null
     or p_expected_key_id !~ '^[a-z0-9][a-z0-9_-]{0,31}$' or p_new_key_id !~ '^[a-z0-9][a-z0-9_-]{0,31}$'
     or p_new_iv is null or octet_length(p_new_iv) <> 12
     or p_new_ciphertext is null or octet_length(p_new_ciphertext) not between 16 and 512
     or p_new_auth_tag is null or octet_length(p_new_auth_tag) <> 16 then
    outcome := 'invalid_input'; return next; return;
  end if;
  select * into credential from private.adapter_credentials c
    where c.workspace_id = w and c.id = p_secret_id for update;
  if not found or credential.revoked_at is not null then outcome := 'secret_unavailable'; return next; return; end if;
  perform 1 from public.adapters a where a.workspace_id = w and a.id = credential.adapter_id for share;
  if not found then outcome := 'secret_unavailable'; return next; return; end if;
  if credential.key_id <> p_expected_key_id or credential.key_id = p_new_key_id then
    outcome := 'conflict'; return next; return;
  end if;
  update private.adapter_credentials c set key_id = p_new_key_id, iv = p_new_iv,
    ciphertext = p_new_ciphertext, auth_tag = p_new_auth_tag
    where c.workspace_id = w and c.id = p_secret_id
    returning c.id, c.key_id into secret_id, key_id;
  outcome := 'ok'; return next;
end $$;

create or replace function private.set_adapter_credential_in_tx(p_adapter_id uuid, p_purpose text, p_secret_id uuid,
  p_key_id text, p_iv bytea, p_ciphertext bytea, p_auth_tag bytea)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  v_kind text;
  v_version integer;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin() then
    return 'forbidden';
  end if;
  if p_adapter_id is null or p_secret_id is null or p_purpose is null or p_key_id is null
     or p_iv is null or p_ciphertext is null or p_auth_tag is null then
    return 'invalid_input';
  end if;
  select a.kind into v_kind from public.adapters a where a.workspace_id = w and a.id = p_adapter_id;
  if not found then return 'not_found'; end if;
  if not ((v_kind = 'email' and p_purpose in ('resend_api_key','resend_webhook_secret','reply_token_key'))
       or (v_kind = 'telegram' and p_purpose in ('telegram_bot_token','telegram_secret_token','reply_token_key'))) then
    return 'invalid_input';
  end if;
  perform 1 from private.adapter_credentials c where c.workspace_id = w and c.adapter_id = p_adapter_id
    and c.purpose = p_purpose order by c.version for update;
  select coalesce(max(c.version),0) + 1 into v_version from private.adapter_credentials c
    where c.workspace_id = w and c.adapter_id = p_adapter_id and c.purpose = p_purpose;
  update private.adapter_credentials c set revoked_at = clock_timestamp()
    where c.workspace_id = w and c.adapter_id = p_adapter_id and c.purpose = p_purpose and c.revoked_at is null;
  insert into private.adapter_credentials (id, workspace_id, adapter_id, purpose, version, key_id, iv, ciphertext, auth_tag,
    created_by_participant_id)
  values (p_secret_id, w, p_adapter_id, p_purpose, v_version, p_key_id, p_iv, p_ciphertext, p_auth_tag, actor);
  perform 1 from public.adapters a where a.workspace_id = w and a.id = p_adapter_id for share;
  if not found then
    raise exception 'adapter vanished' using errcode = '23503';
  end if;
  return 'ok';
exception
  when unique_violation then return 'conflict';
  when foreign_key_violation then return 'not_found';
  when check_violation then return 'invalid_input';
end $$;

create or replace function private.revoke_adapter_binding_in_tx(p_binding_id uuid)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  b public.adapter_bindings%rowtype;
begin
  if w is null or p_binding_id is null or private.current_principal_kind() is distinct from 'human' then
    return 'forbidden';
  end if;
  select * into b from public.adapter_bindings ab where ab.workspace_id = w and ab.id = p_binding_id for no key update;
  if not found then return 'not_found'; end if;
  if not private.is_workspace_admin() and not (b.participant_id = actor and private.current_auth_mode() is not distinct from 'jwt'
       and private.is_active_principal()) then
    return 'forbidden';
  end if;
  if b.status = 'revoked' then return 'already_revoked'; end if;
  update public.adapter_bindings ab set status = 'revoked', revoked_at = clock_timestamp(),
    revoked_by_participant_id = actor, updated_at = clock_timestamp()
    where ab.workspace_id = w and ab.id = b.id;
  return 'ok';
end $$;

do $$ begin
  if to_regclass('auth.users') is not null then
    drop view if exists private.confirmed_account_email;
    create view private.confirmed_account_email with (security_barrier = true) as
      select u.id as user_id, lower(btrim(u.email)) as email,
        (u.email_confirmed_at is not null
          and (u.is_sso_user
            or (u.confirmation_sent_at is not null and u.email_confirmed_at >= u.confirmation_sent_at)
            or (u.invited_at is not null and u.email_confirmed_at >= u.invited_at)
            or (u.email_change_sent_at is not null and u.email_confirmed_at >= u.email_change_sent_at))) as email_confirmed
        from auth.users u
       where u.deleted_at is null
         and (u.banned_until is null or u.banned_until <= clock_timestamp());
    revoke all on private.confirmed_account_email from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
    grant select on private.confirmed_account_email to nech_adapter_writer;
  end if;
end $$;
grant execute on function private.current_user_id() to nech_adapter_writer;

create or replace function private.bind_adapter_email_in_tx(p_adapter_id uuid, p_email text)
returns table (outcome text, binding_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  v_verified boolean;
  v_email text := lower(btrim(p_email));
  prior public.adapter_bindings%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_adapter_id is null or v_email is null or v_email !~ '^[^@\s<>]{1,64}@[a-z0-9.-]{1,190}$' then
    outcome := 'invalid_input'; return next; return;
  end if;
  if to_regclass('private.confirmed_account_email') is null then
    outcome := 'forbidden'; return next; return;
  end if;
  execute 'select exists (select 1 from private.confirmed_account_email where user_id = private.current_user_id() and email_confirmed and email = $1)' into v_verified using v_email;
  if v_verified is not true then outcome := 'forbidden'; return next; return; end if;
  perform 1 from public.adapters a where a.workspace_id = w and a.id = p_adapter_id and a.kind = 'email'
    and a.status = 'active' for share;
  if not found then outcome := 'not_found'; return next; return; end if;
  select * into prior from public.adapter_bindings ab where ab.workspace_id = w and ab.adapter_id = p_adapter_id
    and ab.participant_id = actor and ab.status = 'active' for no key update;
  if found and prior.email_address = v_email then
    outcome := 'ok'; binding_id := prior.id; return next; return;
  end if;
  if found then
    update public.adapter_bindings ab set status = 'revoked', revoked_at = v_now, revoked_by_participant_id = actor,
      updated_at = v_now where ab.workspace_id = w and ab.id = prior.id;
  end if;
  insert into public.adapter_bindings as ab (workspace_id, adapter_id, participant_id, kind, email_address, verified_at,
    created_at, updated_at)
  values (w, p_adapter_id, actor, 'email', v_email, v_now, v_now, v_now)
  returning ab.id into binding_id;
  outcome := 'ok'; return next;
exception
  when unique_violation then outcome := 'conflict'; binding_id := null; return next;
  when check_violation then outcome := 'invalid_input'; binding_id := null; return next;
end $$;

create or replace function private.create_adapter_link_code_in_tx(p_adapter_id uuid, p_code_sha256 text, p_ttl_seconds integer)
returns table (outcome text, link_code_id uuid, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  v_now timestamptz := clock_timestamp();
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_adapter_id is null or p_code_sha256 is null or p_code_sha256 !~ '^[0-9a-f]{64}$'
     or p_ttl_seconds is null or p_ttl_seconds not between 60 and 600 then
    outcome := 'invalid_input'; return next; return;
  end if;
  perform 1 from public.adapters a where a.workspace_id = w and a.id = p_adapter_id and a.kind = 'telegram'
    and a.status = 'active' for share;
  if not found then outcome := 'not_found'; return next; return; end if;
  insert into private.adapter_link_codes as c (workspace_id, adapter_id, participant_id, code_sha256, expires_at, created_at)
  values (w, p_adapter_id, actor, p_code_sha256, v_now + make_interval(secs => p_ttl_seconds), v_now)
  returning c.id, c.expires_at into link_code_id, expires_at;
  outcome := 'ok'; return next;
exception
  when unique_violation then outcome := 'conflict'; link_code_id := null; expires_at := null; return next;
end $$;

drop function if exists private.lookup_adapter_intake(uuid, text);

create or replace function private.lookup_adapter_intake(p_adapter_id uuid, p_kind text)
returns table (workspace_id uuid, status text, email_reply_domain text, purpose text, secret_id uuid, key_id text, iv bytea, ciphertext bytea, auth_tag bytea)
language sql volatile security definer set search_path = '' as $$
  select a.workspace_id, a.status, a.email_reply_domain, c.purpose, c.id, c.key_id, c.iv, c.ciphertext, c.auth_tag
    from public.adapters a
    join private.adapter_credentials c on c.workspace_id = a.workspace_id and c.adapter_id = a.id and c.revoked_at is null
   where a.id = p_adapter_id and a.kind = p_kind and a.status = 'active'
   order by c.purpose
$$;

create or replace function private.adapter_account_valid(p_user_id uuid, p_kind text, p_email text)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_valid boolean;
begin
  if to_regclass('private.confirmed_account_email') is null then return true; end if;
  execute 'select exists (select 1 from private.confirmed_account_email where user_id = $1
    and ($2 = ''telegram'' or ($2 = ''email'' and email_confirmed and email = $3)))'
    into v_valid using p_user_id, p_kind, p_email;
  return v_valid;
end $$;
revoke all on function private.adapter_account_valid(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function private.adapter_account_valid(uuid, text, text) to nech_adapter_writer;

create or replace function private.resolve_adapter_sender(p_adapter_id uuid, p_email text, p_telegram_user_id bigint)
returns table (workspace_id uuid, binding_id uuid, participant_id uuid, user_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
begin
  return query select b.workspace_id, b.id, p.id, p.user_id
    from public.adapters a
    join public.adapter_bindings b on b.workspace_id = a.workspace_id and b.adapter_id = a.id
    join public.participants p on p.workspace_id = b.workspace_id and p.id = b.participant_id
   where a.id = p_adapter_id and a.status = 'active'
     and b.status = 'active' and b.revoked_at is null
     and ((a.kind = 'email' and p_telegram_user_id is null and b.email_address = lower(btrim(p_email)))
       or (a.kind = 'telegram' and p_email is null and b.telegram_user_id = p_telegram_user_id))
     and p.kind = 'human' and p.revoked_at is null and p.user_id is not null
     and private.adapter_account_valid(p.user_id, b.kind, b.email_address);
end $$;

create or replace function private.consume_adapter_link_code(p_adapter_id uuid, p_code_sha256 text, p_telegram_user_id bigint,
  p_telegram_chat_id bigint, p_event_id text)
returns table (outcome text, binding_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid;
  code private.adapter_link_codes%rowtype;
  v_now timestamptz;
  v_constraint text;
begin
  if p_adapter_id is null or p_code_sha256 is null or p_code_sha256 !~ '^[0-9a-f]{64}$'
     or p_telegram_user_id is null or p_telegram_user_id <= 0 or p_telegram_chat_id is null or p_telegram_chat_id = 0
     or p_event_id is null or char_length(p_event_id) not between 1 and 240 then
    outcome := 'invalid'; return next; return;
  end if;
  select a.workspace_id into w from public.adapters a where a.id = p_adapter_id and a.kind = 'telegram' and a.status = 'active';
  if not found then outcome := 'invalid'; return next; return; end if;
  perform pg_catalog.set_config('nech.workspace_id', w::text, true);
  if exists (select 1 from private.adapter_replays r where r.workspace_id = w and r.adapter_id = p_adapter_id
       and r.event_id = p_event_id) then
    outcome := 'duplicate'; return next; return;
  end if;
  begin
    select * into code from private.adapter_link_codes c where c.workspace_id = w and c.adapter_id = p_adapter_id
      and c.code_sha256 = p_code_sha256 for update;
    if not found then outcome := 'invalid'; return next; return; end if;
    perform 1 from public.adapters a where a.workspace_id = w and a.id = p_adapter_id and a.kind = 'telegram'
      and a.status = 'active' for share;
    if not found then outcome := 'invalid'; return next; return; end if;
    v_now := clock_timestamp();
    if code.consumed_at is not null or code.expires_at <= v_now or not exists (
        select 1 from public.participants p where p.workspace_id = w and p.id = code.participant_id
          and p.kind = 'human' and p.revoked_at is null and p.user_id is not null) then
      outcome := 'invalid'; return next; return;
    end if;
    update public.adapter_bindings b set status = 'revoked', revoked_at = v_now, revoked_by_participant_id = code.participant_id,
      updated_at = v_now
      where b.workspace_id = w and b.adapter_id = p_adapter_id and b.status = 'active'
        and (b.telegram_user_id = p_telegram_user_id or b.participant_id = code.participant_id);
    insert into public.adapter_bindings as b (workspace_id, adapter_id, participant_id, kind, telegram_user_id, telegram_chat_id,
      verified_at, created_at, updated_at)
    values (w, p_adapter_id, code.participant_id, 'telegram', p_telegram_user_id, p_telegram_chat_id, v_now, v_now, v_now)
    returning b.id into binding_id;
    update private.adapter_link_codes c set consumed_at = v_now, consumed_binding_id = binding_id
      where c.workspace_id = w and c.id = code.id;
    insert into private.adapter_replays (workspace_id, adapter_id, event_id) values (w, p_adapter_id, p_event_id);
    outcome := 'ok'; return next;
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      outcome := case when v_constraint = 'adapter_replays_pkey' then 'duplicate' else 'invalid' end;
      binding_id := null; return next;
  end;
end $$;

create or replace function private.lookup_adapter_reply_target(p_adapter_id uuid, p_delivery_id uuid, p_chat_id bigint,
  p_provider_message_id text)
returns table (workspace_id uuid, delivery_id uuid, binding_id uuid, participant_id uuid, conversation_id uuid, message_id uuid,
  thread_root_message_id uuid, approval_id uuid, expires_at timestamptz, purpose text)
language sql volatile security definer set search_path = '' as $$
  select d.workspace_id, d.id, d.binding_id, d.participant_id, d.conversation_id, d.message_id,
    coalesce(m.thread_root_message_id, m.id), d.approval_id, d.expires_at, d.purpose
    from public.adapter_deliveries d
    join public.adapters a on a.workspace_id = d.workspace_id and a.id = d.adapter_id
    join public.messages m on m.workspace_id = d.workspace_id and m.conversation_id = d.conversation_id and m.id = d.message_id
   where d.adapter_id = p_adapter_id and a.status = 'active' and d.status = 'sent'
     and ((p_delivery_id is not null and p_chat_id is null and p_provider_message_id is null and d.id = p_delivery_id)
       or (p_delivery_id is null and p_chat_id is not null and p_provider_message_id is not null
         and d.provider_chat_id = p_chat_id and d.provider_message_id = p_provider_message_id))
$$;

drop function if exists private.claim_adapter_replay_in_tx(uuid, text);
drop function if exists private.claim_adapter_replay_in_tx(uuid, uuid, text);

create or replace function private.claim_adapter_replay_in_tx(p_adapter_id uuid, p_binding_id uuid, p_event_id text)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  v_claimed integer;
begin
  if w is null or actor is null or p_adapter_id is null or p_binding_id is null or p_event_id is null
     or char_length(p_event_id) not between 1 and 240
     or private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'adapter' then
    return 'forbidden';
  end if;
  perform 1 from public.adapters a where a.workspace_id = w and a.id = p_adapter_id and a.status = 'active' for share;
  if not found then return 'forbidden'; end if;
  perform 1 from public.adapter_bindings b where b.workspace_id = w and b.id = p_binding_id
    and b.adapter_id = p_adapter_id and b.participant_id = actor
    and b.status = 'active' and b.revoked_at is null
    and private.adapter_account_valid(private.current_user_id(), b.kind, b.email_address) for share;
  if not found then return 'forbidden'; end if;
  insert into private.adapter_replays (workspace_id, adapter_id, event_id) values (w, p_adapter_id, p_event_id)
    on conflict do nothing;
  get diagnostics v_claimed = row_count;
  return case when v_claimed = 1 then 'claimed' else 'duplicate' end;
end $$;

create or replace function private.adapter_next_open(p_windows jsonb, p_at timestamptz)
returns timestamptz language plpgsql stable security invoker set search_path = '' as $$
declare
  v_next timestamptz := p_at;
  v_end timestamptz;
begin
  for step in 0..32 loop
    select max((date_trunc('day', v_next at time zone 'UTC') + make_interval(mins => q."endMinute")
      + case when q."endMinute" <= extract(hour from v_next at time zone 'UTC') * 60 + extract(minute from v_next at time zone 'UTC')
          then interval '1 day' else interval '0' end) at time zone 'UTC')
      into v_end from jsonb_to_recordset(p_windows) as q("startMinute" integer, "endMinute" integer)
      where private.in_quiet_window(q."startMinute", q."endMinute", v_next);
    if v_end is null then return v_next; end if;
    v_next := v_end;
    if v_next >= p_at + interval '24 hours' then return null; end if;
  end loop;
  return null;
end $$;
revoke all on function private.adapter_next_open(jsonb, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.adapter_next_open(jsonb, timestamptz) to nech_adapter_writer;

drop function if exists private.expand_adapter_outbox_in_tx(uuid);

create or replace function private.expand_adapter_outbox_in_tx(p_outbox_id uuid)
returns table (outcome text, target_count integer, adapter_delivery_ids uuid[])
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  ob record;
  msg record;
  target record;
  rules record;
  request_ids uuid[];
  v_now timestamptz;
  v_due timestamptz;
  v_purpose text;
  v_approval uuid;
  v_id uuid;
  v_ids uuid[] := '{}'::uuid[];
begin
  if private.current_principal_kind() is distinct from 'worker' or w is null or p_outbox_id is null
     or p_outbox_id is distinct from private.current_outbox_id() then
    return query select 'forbidden'::text, 0, '{}'::uuid[]; return;
  end if;
  select oe.id, oe.conversation_id, oe.message_id, oe.status, oe.created_at, oe.payload_mode_override into ob
    from public.outbox_events oe where oe.workspace_id = w and oe.id = p_outbox_id for share;
  if not found then return query select 'not_found'::text, 0, '{}'::uuid[]; return; end if;
  if ob.status <> 'pending' then return query select 'already_expanded'::text, 0, '{}'::uuid[]; return; end if;
  if ob.payload_mode_override is not null then return query select 'skipped'::text, 0, '{}'::uuid[]; return; end if;
  select m.sender_participant_id, m.deleted_at, m.kind, m.approval_id, m.causation_id, m.request_id, m.policy_request_id into msg
    from public.messages m where m.workspace_id = w and m.conversation_id = ob.conversation_id and m.id = ob.message_id;
  if not found or msg.deleted_at is not null then return query select 'skipped'::text, 0, '{}'::uuid[]; return; end if;
  request_ids := private.collect_chain_request_ids(w, ob.conversation_id, msg.causation_id, msg.request_id, msg.policy_request_id);
  for target in
    select b.id as binding_id, b.adapter_id, b.participant_id
      from public.conversation_members cm
      join public.participants p on p.workspace_id = cm.workspace_id and p.id = cm.participant_id
      join public.adapter_bindings b on b.workspace_id = p.workspace_id and b.participant_id = p.id
      join public.adapters a on a.workspace_id = b.workspace_id and a.id = b.adapter_id
     where cm.workspace_id = w and cm.conversation_id = ob.conversation_id and cm.revoked_at is null
       and cm.participant_id <> msg.sender_participant_id
       and p.kind = 'human' and p.revoked_at is null
       and b.status = 'active' and b.revoked_at is null and b.notifications_enabled
       and private.adapter_account_valid(p.user_id, b.kind, b.email_address)
       and a.status = 'active'
     order by b.id
  loop
    select * into strict rules from private.resolve_effective_policy(w, ob.conversation_id, target.participant_id, request_ids);
    if rules.paused or rules.wake_mode = 'manual'
       or (rules.wake_mode = 'mentions_and_requests' and not private.message_wakes_participant(w, ob.conversation_id, ob.message_id, target.participant_id)) then
      continue;
    end if;
    v_now := clock_timestamp();
    v_due := private.adapter_next_open(rules.quiet_windows, v_now);
    if v_due is null or v_due >= ob.created_at + interval '24 hours' then continue; end if;
    v_purpose := 'message';
    v_approval := null;
    if msg.kind = 'approval_request' and exists (select 1 from public.approvals ap where ap.workspace_id = w
         and ap.id = msg.approval_id and ap.required_approver_participant_id = target.participant_id) then
      v_purpose := 'approval_request';
      v_approval := msg.approval_id;
    end if;
    insert into public.adapter_deliveries (workspace_id, adapter_id, binding_id, participant_id, conversation_id, message_id,
      outbox_id, approval_id, purpose, next_attempt_at, expires_at, created_at, updated_at)
    values (w, target.adapter_id, target.binding_id, target.participant_id, ob.conversation_id, ob.message_id, ob.id,
      v_approval, v_purpose, v_due, ob.created_at + interval '24 hours', v_now, v_now)
    on conflict (workspace_id, binding_id, message_id) do nothing
    returning id into v_id;
    if found then
      v_ids := v_ids || v_id;
    end if;
  end loop;
  return query select 'expanded'::text, coalesce(array_length(v_ids, 1), 0), v_ids;
end $$;

drop function if exists private.list_due_adapter_deliveries_for_worker(integer);
drop function if exists private.list_due_adapter_deliveries_for_worker(timestamptz, uuid, integer);

create or replace function private.list_due_adapter_deliveries_for_worker(
  p_after_due_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 100
)
returns table (workspace_id uuid, adapter_delivery_id uuid, due_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  t timestamptz := clock_timestamp();
begin
  if p_limit is null or p_limit not between 1 and 500 or ((p_after_due_at is null) <> (p_after_id is null)) then
    raise exception 'invalid due adapter delivery cursor or limit' using errcode = '22023';
  end if;
  return query
    select d.workspace_id, d.id, coalesce(d.lease_expires_at, d.next_attempt_at) as due_at
      from public.adapter_deliveries d
     where ((d.status = 'pending' and d.next_attempt_at <= t)
         or (d.status = 'leased' and d.lease_expires_at <= t))
       and (p_after_due_at is null
         or (coalesce(d.lease_expires_at, d.next_attempt_at), d.id) > (p_after_due_at, p_after_id))
     order by coalesce(d.lease_expires_at, d.next_attempt_at) asc, d.id asc
     limit p_limit;
end $$;

create or replace function private.lookup_adapter_delivery_for_worker(p_workspace_id uuid, p_adapter_delivery_id uuid)
returns table (workspace_id uuid, adapter_delivery_id uuid)
language sql volatile security definer set search_path = '' as $$
  select d.workspace_id, d.id from public.adapter_deliveries d where d.workspace_id = p_workspace_id and d.id = p_adapter_delivery_id
$$;

drop function if exists private.claim_adapter_delivery_in_tx(uuid);

create or replace function private.claim_adapter_delivery_in_tx(p_id uuid)
returns table (outcome text, lease_token bigint, attempt integer, dead_letter_reason text, adapter_id uuid, adapter_kind text,
  purpose text, email_address text, telegram_chat_id bigint, conversation_id uuid, conversation_kind text, channel_name text,
  message_id uuid, thread_root_message_id uuid, sender_display_name text, message_text text, approval_id uuid,
  approval_action text, approval_reason text, approval_consequences text, approval_parameters_sha256 text, approval_expires_at timestamptz, expires_at timestamptz,
  email_from text, email_reply_domain text, envelopes_json jsonb, frozen_email_body text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  d public.adapter_deliveries%rowtype;
  b public.adapter_bindings%rowtype;
  v_kind text;
  v_email_from text;
  v_email_reply_domain text;
  v_envelopes_json jsonb := '[]'::jsonb;
  v_now timestamptz;
  v_terminal text;
  rules record;
  v_requests uuid[];
  v_next timestamptz;
  v_token bigint;
begin
  if private.current_principal_kind() is distinct from 'worker' or w is null or p_id is null
     or p_id is distinct from private.current_adapter_delivery_id() then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into d from public.adapter_deliveries ad where ad.workspace_id = w and ad.id = p_id for update skip locked;
  if not found then
    if exists (select 1 from public.adapter_deliveries ad where ad.workspace_id = w and ad.id = p_id) then
      outcome := 'busy'; return next; return;
    end if;
    outcome := 'not_found'; return next; return;
  end if;
  select a.kind, a.email_from, a.email_reply_domain into v_kind, v_email_from, v_email_reply_domain
    from public.adapters a where a.workspace_id = w and a.id = d.adapter_id and a.status = 'active' for share;
  select * into b from public.adapter_bindings ab where ab.workspace_id = w and ab.id = d.binding_id
    and ab.status = 'active' and ab.revoked_at is null for share;
  v_now := clock_timestamp();
  if not ((d.status = 'pending' and d.next_attempt_at <= v_now) or (d.status = 'leased' and d.lease_expires_at <= v_now)) then
    outcome := 'none'; return next; return;
  end if;
  if d.status = 'leased' then
    insert into private.adapter_delivery_attempts (workspace_id, adapter_delivery_id, lease_token, outcome, failure_code,
      started_at, finished_at)
    values (w, d.id, d.lease_token, 'retry', 'LEASE_EXPIRED', d.updated_at, v_now);
  end if;
  if v_kind is null or b.id is null or not b.notifications_enabled or not exists (
      select 1 from public.participants p join public.conversation_members cm on cm.workspace_id = p.workspace_id
        and cm.participant_id = p.id and cm.conversation_id = d.conversation_id
       where p.workspace_id = w and p.id = d.participant_id and p.revoked_at is null and cm.revoked_at is null
         and private.adapter_account_valid(p.user_id, b.kind, b.email_address)) then
    v_terminal := 'TARGET_REVOKED';
  elsif exists (select 1 from public.messages m where m.workspace_id = w and m.conversation_id = d.conversation_id
      and m.id = d.message_id and m.deleted_at is not null) then
    v_terminal := 'MESSAGE_DELETED';
  elsif d.expires_at <= v_now or exists (
    select 1 from public.approvals ap where ap.workspace_id = w and ap.id = d.approval_id and (ap.status = 'expired' or ap.expires_at <= v_now)) then
    v_terminal := 'TTL_EXPIRED';
  elsif d.approval_id is not null and not exists (
    select 1 from public.approvals ap where ap.workspace_id = w and ap.id = d.approval_id
      and ap.status in ('pending', 'clarification_requested')) then
    v_terminal := 'TARGET_REVOKED';
  elsif d.attempt >= 8 then
    v_terminal := 'MAX_ATTEMPTS';
  end if;
  if v_terminal is null then
    select private.collect_chain_request_ids(w, d.conversation_id, m.causation_id, m.request_id, m.policy_request_id)
      into v_requests from public.messages m
      where m.workspace_id = w and m.conversation_id = d.conversation_id and m.id = d.message_id;
    select * into strict rules from private.resolve_effective_policy(w, d.conversation_id, d.participant_id, v_requests);
    v_next := private.adapter_next_open(rules.quiet_windows, v_now);
    if rules.paused or rules.wake_mode = 'manual'
       or (rules.wake_mode = 'mentions_and_requests'
         and not private.message_wakes_participant(w, d.conversation_id, d.message_id, d.participant_id)) then
      v_terminal := 'TARGET_REVOKED';
    elsif v_next is null or v_next >= d.expires_at then
      v_terminal := 'TTL_EXPIRED';
    elsif v_next > v_now then
      update public.adapter_deliveries ad set status = 'pending', next_attempt_at = v_next,
        updated_at = v_now, lease_expires_at = null where ad.workspace_id = w and ad.id = d.id;
      outcome := 'none'; return next; return;
    end if;
  end if;
  v_token := d.lease_token + 1;
  if v_terminal is not null then
    update public.adapter_deliveries ad set status = 'dead_letter', lease_token = v_token, lease_expires_at = null,
      last_failure_code = v_terminal, dead_letter_reason = v_terminal, frozen_email_body = null, updated_at = v_now
      where ad.workspace_id = w and ad.id = d.id;
    insert into private.adapter_delivery_attempts (workspace_id, adapter_delivery_id, lease_token, outcome, failure_code,
      started_at, finished_at)
    values (w, d.id, v_token, 'dead_letter', v_terminal, v_now, v_now);
    outcome := 'dead_lettered'; lease_token := v_token; attempt := d.attempt; dead_letter_reason := v_terminal;
    return next; return;
  end if;
  update public.adapter_deliveries ad set status = 'leased', lease_token = v_token, attempt = d.attempt + 1,
    lease_expires_at = v_now + interval '90 seconds', updated_at = v_now
    where ad.workspace_id = w and ad.id = d.id;
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'secretId', c.id,
        'purpose', c.purpose,
        'keyId', c.key_id,
        'iv', pg_catalog.encode(c.iv, 'base64'),
        'ciphertext', pg_catalog.encode(c.ciphertext, 'base64'),
        'authTag', pg_catalog.encode(c.auth_tag, 'base64')
      )
      order by c.purpose asc
    ),
    '[]'::jsonb
  )
    into v_envelopes_json
    from private.adapter_credentials c
   where c.workspace_id = w
     and c.adapter_id = d.adapter_id
     and c.revoked_at is null
     and c.purpose in ('resend_api_key', 'telegram_bot_token', 'reply_token_key');
  return query
    select 'claimed'::text, v_token, d.attempt + 1, null::text, d.adapter_id, v_kind, d.purpose, b.email_address,
      b.telegram_chat_id, d.conversation_id, c.kind, ch.name, d.message_id, coalesce(m.thread_root_message_id, m.id),
      sp.display_name,
      (select string_agg(e->>'text', E'\n' order by o) from jsonb_array_elements(m.blocks) with ordinality as x(e, o)
        where e->>'type' = 'text'),
      d.approval_id, ap.action, ap.reason, ap.consequences, ap.parameters_sha256, ap.expires_at, d.expires_at,
      v_email_from, v_email_reply_domain, v_envelopes_json, d.frozen_email_body
      from public.messages m
      join public.conversations c on c.workspace_id = m.workspace_id and c.id = m.conversation_id
      left join public.channels ch on ch.workspace_id = c.workspace_id and ch.conversation_id = c.id
      left join public.participants sp on sp.workspace_id = m.workspace_id and sp.id = m.sender_participant_id
      left join public.approvals ap on ap.workspace_id = m.workspace_id and ap.id = d.approval_id
     where m.workspace_id = w and m.conversation_id = d.conversation_id and m.id = d.message_id;
end $$;

create or replace function private.freeze_adapter_email_payload_in_tx(p_id uuid, p_lease_token bigint, p_body text)
returns table (outcome text, frozen_email_body text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  d public.adapter_deliveries%rowtype;
  v_kind text;
begin
  if private.current_principal_kind() is distinct from 'worker' or w is null or p_id is null
     or p_id is distinct from private.current_adapter_delivery_id()
     or p_lease_token is null or p_lease_token < 1 then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into d from public.adapter_deliveries ad where ad.workspace_id = w and ad.id = p_id for update;
  if not found or d.status <> 'leased' or d.lease_token <> p_lease_token then
    outcome := 'stale'; return next; return;
  end if;
  select a.kind into v_kind from public.adapters a where a.workspace_id = w and a.id = d.adapter_id;
  if v_kind is distinct from 'email' then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_body is null or octet_length(p_body) not between 2 and 524288 then
    outcome := 'payload_too_large'; return next; return;
  end if;
  if d.frozen_email_body is null then
    update public.adapter_deliveries ad
       set frozen_email_body = p_body, updated_at = clock_timestamp()
     where ad.workspace_id = w and ad.id = d.id;
    outcome := 'ok'; frozen_email_body := p_body; return next; return;
  end if;
  outcome := 'ok'; frozen_email_body := d.frozen_email_body; return next;
end $$;

create or replace function private.complete_adapter_delivery_in_tx(p_id uuid, p_lease_token bigint, p_verdict text,
  p_failure_code text, p_http_status integer, p_retry_delay_ms integer, p_started_at timestamptz,
  p_provider_message_id text, p_provider_chat_id bigint)
returns table (outcome text, status text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  d public.adapter_deliveries%rowtype;
  v_now timestamptz;
  v_status text;
  v_attempt_outcome text;
  v_dead text;
  v_failure text;
  v_next timestamptz;
begin
  if private.current_principal_kind() is distinct from 'worker' or w is null or p_id is null
     or p_id is distinct from private.current_adapter_delivery_id() then
    return query select 'forbidden'::text, null::text; return;
  end if;
  if p_lease_token is null or p_lease_token < 1 or p_started_at is null or p_verdict is null
     or p_verdict not in ('sent','transient','terminal')
     or (p_http_status is not null and p_http_status not between 100 and 599)
     or (p_verdict = 'sent' and (p_failure_code is not null or p_retry_delay_ms is not null or p_provider_message_id is null
       or char_length(p_provider_message_id) not between 1 and 200))
     or (p_verdict <> 'sent' and (p_provider_message_id is not null or p_provider_chat_id is not null))
     or (p_verdict = 'transient' and (p_failure_code is null
       or p_failure_code not in ('HTTP_408','HTTP_409','HTTP_429','HTTP_5XX','DNS_FAILURE','TIMEOUT','TRANSPORT_ERROR')
       or p_retry_delay_ms is null or p_retry_delay_ms not between 15000 and 900000))
     or (p_verdict = 'terminal' and (p_failure_code is null
       or p_failure_code not in ('HTTP_4XX','HTTP_UNEXPECTED_STATUS','RESPONSE_TOO_LARGE','PAYLOAD_TOO_LARGE','MISSING_SECRET','SECRET_UNREADABLE','TARGET_REVOKED')
       or p_retry_delay_ms is not null)) then
    raise exception 'invalid complete_adapter_delivery_in_tx arguments' using errcode = '22023';
  end if;
  select * into d from public.adapter_deliveries ad where ad.workspace_id = w and ad.id = p_id for update;
  if not found or d.lease_token <> p_lease_token or d.status <> 'leased' then
    return query select 'stale_lease'::text, null::text; return;
  end if;
  v_now := clock_timestamp();
  v_next := d.next_attempt_at;
  if p_verdict = 'sent' then
    v_status := 'sent'; v_attempt_outcome := 'sent';
  elsif p_verdict = 'terminal' then
    v_status := 'dead_letter'; v_attempt_outcome := 'dead_letter'; v_dead := p_failure_code; v_failure := p_failure_code;
  else
    v_failure := p_failure_code;
    if d.attempt >= 8 then
      v_status := 'dead_letter'; v_attempt_outcome := 'dead_letter'; v_dead := 'MAX_ATTEMPTS';
    elsif d.expires_at <= v_now or v_now + (p_retry_delay_ms * interval '1 millisecond') > d.expires_at then
      v_status := 'dead_letter'; v_attempt_outcome := 'dead_letter'; v_dead := 'TTL_EXPIRED';
    else
      v_status := 'pending'; v_attempt_outcome := 'retry'; v_next := v_now + (p_retry_delay_ms * interval '1 millisecond');
    end if;
  end if;
  update public.adapter_deliveries ad set status = v_status, lease_expires_at = null, next_attempt_at = v_next,
    last_failure_code = v_failure, dead_letter_reason = v_dead,
    provider_message_id = case when v_status = 'sent' then p_provider_message_id end,
    provider_chat_id = case when v_status = 'sent' then p_provider_chat_id end,
    sent_at = case when v_status = 'sent' then v_now end,
    frozen_email_body = case when v_status in ('pending','leased') then ad.frozen_email_body end,
    updated_at = v_now
    where ad.workspace_id = w and ad.id = d.id and ad.lease_token = p_lease_token and ad.status = 'leased';
  insert into private.adapter_delivery_attempts (workspace_id, adapter_delivery_id, lease_token, outcome, failure_code,
    http_status, started_at, finished_at)
  values (w, d.id, p_lease_token, v_attempt_outcome, coalesce(v_dead, v_failure), p_http_status, p_started_at, v_now);
  return query select 'completed'::text, v_status;
end $$;

drop function if exists private.load_delivery_payload_in_tx(uuid, bigint);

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
  pointer_json jsonb,
  transport text,
  provider text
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
  v_transport text;
  v_provider text;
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

  select coalesce(v_outbox.payload_mode_override,c.delivery_payload_mode), c.transport, c.provider
    into v_mode, v_transport, v_provider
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
      null::jsonb, v_envelopes_json, v_mode, v_pointer, v_transport, v_provider;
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
      null::jsonb,
      v_transport,
      v_provider;
end;
$$;

grant create on schema private to nech_adapter_writer, nech_delivery_writer;

create or replace function private.has_idempotent_message_in_tx(
  p_conversation_id uuid,
  p_idempotency_key text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select
    private.current_workspace_id() is not null
    and private.current_participant_id() is not null
    and p_conversation_id is not null
    and p_idempotency_key is not null
    and pg_catalog.char_length(p_idempotency_key) between 1 and 256
    and private.is_active_principal()
    and private.is_conversation_member(private.current_workspace_id(), p_conversation_id)
    and (private.has_scope('messages:send') or private.has_scope('requests:write'))
    and exists (
      select 1
      from public.messages m
      where m.workspace_id = private.current_workspace_id()
        and m.conversation_id = p_conversation_id
        and m.sender_participant_id = private.current_participant_id()
        and m.idempotency_key = p_idempotency_key
        and m.kind = 'message'
    )
$$;

alter function private.current_adapter_delivery_id() owner to postgres;
alter function private.current_auth_mode() owner to postgres;
alter function private.adapter_binding_is_active(uuid, uuid) owner to nech_adapter_writer;
alter function private.set_adapter_in_tx(uuid, text, integer, jsonb) owner to nech_adapter_writer;
alter function private.read_adapter_credential_for_reseal(uuid) owner to nech_adapter_writer;
alter function private.reseal_adapter_credential_in_tx(uuid, text, text, bytea, bytea, bytea) owner to nech_adapter_writer;
alter function private.set_adapter_credential_in_tx(uuid, text, uuid, text, bytea, bytea, bytea) owner to nech_adapter_writer;
alter function private.revoke_adapter_binding_in_tx(uuid) owner to nech_adapter_writer;
alter function private.bind_adapter_email_in_tx(uuid, text) owner to nech_adapter_writer;
alter function private.create_adapter_link_code_in_tx(uuid, text, integer) owner to nech_adapter_writer;
alter function private.lookup_adapter_intake(uuid, text) owner to nech_adapter_writer;
alter function private.resolve_adapter_sender(uuid, text, bigint) owner to nech_adapter_writer;
alter function private.consume_adapter_link_code(uuid, text, bigint, bigint, text) owner to nech_adapter_writer;
alter function private.lookup_adapter_reply_target(uuid, uuid, bigint, text) owner to nech_adapter_writer;
alter function private.claim_adapter_replay_in_tx(uuid, uuid, text) owner to nech_adapter_writer;
alter function private.expand_adapter_outbox_in_tx(uuid) owner to nech_adapter_writer;
alter function private.list_due_adapter_deliveries_for_worker(timestamptz, uuid, integer) owner to nech_adapter_writer;
alter function private.lookup_adapter_delivery_for_worker(uuid, uuid) owner to nech_adapter_writer;
alter function private.claim_adapter_delivery_in_tx(uuid) owner to nech_adapter_writer;
alter function private.freeze_adapter_email_payload_in_tx(uuid, bigint, text) owner to nech_adapter_writer;
alter function private.complete_adapter_delivery_in_tx(uuid, bigint, text, text, integer, integer, timestamptz, text, bigint) owner to nech_adapter_writer;
alter function private.has_idempotent_message_in_tx(uuid, text) owner to nech_adapter_writer;
alter function private.load_delivery_payload_in_tx(uuid, bigint) owner to nech_delivery_writer;

revoke create on schema private from nech_adapter_writer, nech_delivery_writer;

revoke all on function private.current_adapter_delivery_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
grant execute on function private.current_adapter_delivery_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_adapter_writer;
revoke all on function private.current_auth_mode() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
grant execute on function private.current_auth_mode() to nech_ticket_writer, nech_message_writer, nech_governance_writer, nech_tenant, nech_worker, nech_auth_helper, nech_adapter_writer, nech_knowledge_writer;
revoke all on function private.adapter_binding_is_active(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.adapter_binding_is_active(uuid, uuid) to nech_auth_helper;
revoke all on function private.set_adapter_in_tx(uuid, text, integer, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.set_adapter_in_tx(uuid, text, integer, jsonb) to nech_tenant;
revoke all on function private.read_adapter_credential_for_reseal(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.reseal_adapter_credential_in_tx(uuid, text, text, bytea, bytea, bytea) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.set_adapter_credential_in_tx(uuid, text, uuid, text, bytea, bytea, bytea) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.read_adapter_credential_for_reseal(uuid) to nech_tenant;
grant execute on function private.reseal_adapter_credential_in_tx(uuid, text, text, bytea, bytea, bytea) to nech_tenant;
grant execute on function private.set_adapter_credential_in_tx(uuid, text, uuid, text, bytea, bytea, bytea) to nech_tenant;
revoke all on function private.revoke_adapter_binding_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.revoke_adapter_binding_in_tx(uuid) to nech_tenant;
revoke all on function private.bind_adapter_email_in_tx(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.bind_adapter_email_in_tx(uuid, text) to nech_tenant;
revoke all on function private.create_adapter_link_code_in_tx(uuid, text, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.create_adapter_link_code_in_tx(uuid, text, integer) to nech_tenant;
revoke all on function private.lookup_adapter_intake(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.lookup_adapter_intake(uuid, text) to nech_runtime;
revoke all on function private.resolve_adapter_sender(uuid, text, bigint) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.resolve_adapter_sender(uuid, text, bigint) to nech_runtime;
revoke all on function private.consume_adapter_link_code(uuid, text, bigint, bigint, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.consume_adapter_link_code(uuid, text, bigint, bigint, text) to nech_runtime;
revoke all on function private.lookup_adapter_reply_target(uuid, uuid, bigint, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.lookup_adapter_reply_target(uuid, uuid, bigint, text) to nech_runtime;
revoke all on function private.claim_adapter_replay_in_tx(uuid, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.claim_adapter_replay_in_tx(uuid, uuid, text) to nech_tenant;
revoke all on function private.expand_adapter_outbox_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.expand_adapter_outbox_in_tx(uuid) to nech_worker;
revoke all on function private.list_due_adapter_deliveries_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.list_due_adapter_deliveries_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;
revoke all on function private.lookup_adapter_delivery_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.lookup_adapter_delivery_for_worker(uuid, uuid) to nech_worker_runtime;
revoke all on function private.claim_adapter_delivery_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.claim_adapter_delivery_in_tx(uuid) to nech_worker;
revoke all on function private.freeze_adapter_email_payload_in_tx(uuid, bigint, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.freeze_adapter_email_payload_in_tx(uuid, bigint, text) to nech_worker;
revoke all on function private.complete_adapter_delivery_in_tx(uuid, bigint, text, text, integer, integer, timestamptz, text, bigint) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.complete_adapter_delivery_in_tx(uuid, bigint, text, text, integer, integer, timestamptz, text, bigint) to nech_worker;
revoke all on function private.has_idempotent_message_in_tx(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.has_idempotent_message_in_tx(uuid, text) to nech_tenant;
revoke all on function private.load_delivery_payload_in_tx(uuid, bigint) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
grant execute on function private.load_delivery_payload_in_tx(uuid, bigint) to nech_worker;

grant execute on function private.read_uuid_claim(text) to nech_adapter_writer;
grant execute on function private.current_workspace_id() to nech_adapter_writer;
grant execute on function private.current_participant_id() to nech_adapter_writer;
grant execute on function private.current_principal_kind() to nech_adapter_writer;
grant execute on function private.current_outbox_id() to nech_adapter_writer;
grant execute on function private.is_active_principal() to nech_adapter_writer;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_adapter_writer;
grant execute on function private.has_scope(text) to nech_adapter_writer;
grant execute on function private.is_workspace_admin() to nech_adapter_writer;
grant execute on function private.collect_chain_request_ids(uuid, uuid, uuid, uuid, uuid) to nech_adapter_writer;
grant execute on function private.resolve_effective_policy(uuid, uuid, uuid, uuid[]) to nech_adapter_writer;
grant execute on function private.in_quiet_window(integer, integer, timestamptz) to nech_adapter_writer;
grant execute on function private.message_wakes_participant(uuid, uuid, uuid, uuid) to nech_adapter_writer;

create or replace function private.issue_stream_ticket(
  p_token_hash text,
  p_conversation_id uuid,
  p_stream_expires_at timestamptz
)
returns table (
  outcome text,
  expires_at timestamptz,
  stream_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
  v_user_id uuid := private.current_user_id();
  v_now timestamptz;
  v_expires_at timestamptz;
  v_max_stream_expires timestamptz;
  v_stream_expires_at timestamptz;
begin
  if private.current_auth_mode() = 'adapter' then
    return query select 'forbidden'::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return query select 'invalid_input'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_participant_id is null
     or v_user_id is null
     or not private.is_active_principal()
     or not private.has_scope('messages:read') then
    return query select 'forbidden'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_conversation_id is not null
     and not private.is_conversation_member(v_workspace_id, p_conversation_id) then
    return query select 'conversation_unavailable'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_max_stream_expires := v_now + interval '15 minutes';

  if p_stream_expires_at is null then
    v_stream_expires_at := v_max_stream_expires;
  elsif p_stream_expires_at <= v_now then
    return query select 'expired'::text, null::timestamptz, null::timestamptz;
    return;
  else
    v_stream_expires_at := least(v_max_stream_expires, p_stream_expires_at);
  end if;

  v_expires_at := least(v_now + interval '60 seconds', v_stream_expires_at);

  delete from private.stream_tickets
   where token_hash in (
     select st.token_hash
       from private.stream_tickets st
      where st.expires_at < v_now - interval '5 minutes'
      order by st.expires_at asc, st.token_hash asc
      limit 100
      for update skip locked
   );

  insert into private.stream_tickets (
    token_hash,
    workspace_id,
    participant_id,
    user_id,
    conversation_id,
    created_at,
    expires_at,
    stream_expires_at
  ) values (
    p_token_hash,
    v_workspace_id,
    v_participant_id,
    v_user_id,
    p_conversation_id,
    v_now,
    v_expires_at,
    v_stream_expires_at
  );

  return query select 'ok'::text, v_expires_at, v_stream_expires_at;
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
  if private.current_auth_mode() = 'adapter' then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;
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

create or replace function private.mark_conversation_read_in_tx(
  p_conversation_id uuid,
  p_target_sequence bigint
)
returns table (
  outcome text,
  last_read_sequence bigint,
  unread_count integer,
  unread_mention_count integer,
  marked_inbox_count integer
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
  v_caller_active boolean;
  v_head_sequence bigint;
  v_current_cursor bigint;
  v_effective_target bigint;
  v_next_cursor bigint;
  v_marked_count integer := 0;
  v_unread_count integer := 0;
  v_unread_mention_count integer := 0;
begin
  if private.current_auth_mode() = 'adapter' then
    return query select 'forbidden_scope'::text, 0::bigint, 0, 0, 0;
    return;
  end if;
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null then
    return query select 'invalid_input'::text, 0::bigint, 0, 0, 0;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, 0::bigint, 0, 0, 0;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, 0::bigint, 0, 0, 0;
      return;
    end if;
  elsif v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, 0::bigint, 0, 0, 0;
      return;
    end if;
  end if;

  if not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, 0::bigint, 0, 0, 0;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
   for share;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) into v_caller_active;

  if not v_caller_active then
    return query select 'forbidden_participant'::text, 0::bigint, 0, 0, 0;
    return;
  end if;

  select c.last_sequence
    into v_head_sequence
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'conversation_unavailable'::text, 0::bigint, 0, 0, 0;
    return;
  end if;

  select cm.last_read_sequence
    into v_current_cursor
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null
   for no key update;

  if not found then
    return query select 'conversation_unavailable'::text, 0::bigint, 0, 0, 0;
    return;
  end if;

  if p_target_sequence is null then
    v_effective_target := v_head_sequence;
  elsif p_target_sequence < 0 or p_target_sequence > v_head_sequence then
    return query select 'invalid_sequence'::text, v_current_cursor, 0, 0, 0;
    return;
  else
    v_effective_target := p_target_sequence;
  end if;

  v_next_cursor := greatest(v_current_cursor, v_effective_target);

  if v_next_cursor > v_current_cursor then
    update public.conversation_members cm
       set last_read_sequence = v_next_cursor,
           updated_at = now()
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id;
  end if;

  update public.inbox_items ii
     set read_at = now()
    from public.messages m
   where ii.workspace_id = v_workspace_id
     and ii.conversation_id = p_conversation_id
     and ii.recipient_participant_id = v_caller_id
     and ii.read_at is null
     and m.workspace_id = ii.workspace_id
     and m.conversation_id = ii.conversation_id
     and m.id = ii.message_id
     and m.sequence <= v_next_cursor;

  get diagnostics v_marked_count = row_count;

  select pg_catalog.count(*)::integer
    into v_unread_count
    from public.inbox_items ii
    join public.messages m
      on m.workspace_id = ii.workspace_id
     and m.conversation_id = ii.conversation_id
     and m.id = ii.message_id
   where ii.workspace_id = v_workspace_id
     and ii.conversation_id = p_conversation_id
     and ii.recipient_participant_id = v_caller_id
     and ii.read_at is null
     and m.deleted_at is null;

  select pg_catalog.count(*)::integer
    into v_unread_mention_count
    from public.inbox_items ii
    join public.messages m
      on m.workspace_id = ii.workspace_id
     and m.conversation_id = ii.conversation_id
     and m.id = ii.message_id
    join public.message_mentions mm
      on mm.workspace_id = m.workspace_id
     and mm.conversation_id = m.conversation_id
     and mm.message_id = m.id
     and mm.mentioned_participant_id = v_caller_id
   where ii.workspace_id = v_workspace_id
     and ii.conversation_id = p_conversation_id
     and ii.recipient_participant_id = v_caller_id
     and ii.read_at is null
     and m.deleted_at is null;

  return query
    select
      'ok'::text,
      v_next_cursor,
      v_unread_count,
      v_unread_mention_count,
      v_marked_count;
end;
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
  if private.current_auth_mode() = 'adapter' then
    outcome := 'forbidden'; return next; return;
  end if;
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

create or replace function private.cancel_approval_in_tx(p_approval_id uuid)
returns table (outcome text, reason text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  a public.approvals%rowtype;
  t timestamptz;
begin
  if private.current_auth_mode() = 'adapter' then
    outcome := 'forbidden'; return next; return;
  end if;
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
  if private.current_auth_mode() = 'adapter' then
    outcome := 'forbidden'; return next; return;
  end if;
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

create or replace function private.admin_update_participant_profile_in_tx(
  p_target_participant_id uuid,
  p_set_handle boolean,
  p_handle text,
  p_set_description boolean,
  p_description text,
  p_set_capabilities boolean,
  p_capabilities text[],
  p_set_knowledge_domains boolean,
  p_knowledge_domains text[],
  p_expected_revision integer default null
)
returns table (
  outcome text,
  participant_id uuid,
  handle text,
  display_name text,
  kind text,
  role text,
  description text,
  capabilities text[],
  knowledge_domains text[],
  profile_revision integer,
  active boolean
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
  v_lock_ids uuid[];
  v_pid uuid;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_caller_found boolean := false;
  v_next_handle text;
  v_next_description text;
  v_next_caps text[];
  v_next_domains text[];
  v_tag text;
  v_now timestamptz;
begin
  if private.current_auth_mode() = 'adapter' then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_principal_kind is distinct from 'human' then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_workspace_id is null
     or v_caller_id is null
     or p_target_participant_id is null
     or p_set_handle is null
     or p_set_description is null
     or p_set_capabilities is null
     or p_set_knowledge_domains is null
     or (not p_set_handle and not p_set_description and not p_set_capabilities and not p_set_knowledge_domains)
     or (p_expected_revision is not null and p_expected_revision < 0) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if p_set_handle then
    if p_handle is null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    v_next_handle := pg_catalog.lower(pg_catalog.btrim(p_handle, E' \t\r\n'));
    if pg_catalog.left(v_next_handle, 1) = '@' then
      v_next_handle := pg_catalog.substr(v_next_handle, 2);
    end if;
    if pg_catalog.char_length(v_next_handle) < 2
       or pg_catalog.char_length(v_next_handle) > 32
       or v_next_handle !~ '^[a-z0-9]([a-z0-9_-]{0,30}[a-z0-9])?$'
       or v_next_handle in ('all', 'channel', 'everyone', 'here', 'nech', 'system') then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_description then
    if p_description is null then
      v_next_description := null;
    else
      v_next_description := pg_catalog.btrim(p_description, E' \t\r\n');
      if pg_catalog.char_length(v_next_description) < 1 or pg_catalog.char_length(v_next_description) > 2000 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end if;
  end if;

  if p_set_capabilities then
    if p_capabilities is null or pg_catalog.array_position(p_capabilities, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_capabilities
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_caps
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_capabilities) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_caps) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_knowledge_domains then
    if p_knowledge_domains is null or pg_catalog.array_position(p_knowledge_domains, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_knowledge_domains
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_knowledge_domains) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_domains) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_ids
    from pg_catalog.unnest(array[v_caller_id, p_target_participant_id]) as pid
   where pid is not null;

  foreach v_pid in array v_lock_ids
  loop
    if v_pid = p_target_participant_id then
      select *
        into v_target
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_pid
       for no key update;
      v_target_found := found;
      if v_pid = v_caller_id then
        v_caller := v_target;
        v_caller_found := v_target_found;
      end if;
    else
      select *
        into v_caller
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_pid
       for share;
      v_caller_found := found;
    end if;
  end loop;

  if not v_caller_found
     or v_caller.kind <> 'human'
     or v_caller.role not in ('owner', 'admin')
     or v_caller.revoked_at is not null then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if not v_target_found or v_target.revoked_at is not null then
    return query select 'participant_unavailable'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_target.kind not in ('agent', 'service') then
    return query select 'forbidden_target'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_expected_revision is not null and v_target.profile_revision <> p_expected_revision then
    return query select 'stale_revision'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_set_handle and v_next_handle is distinct from v_target.handle then
    perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(v_workspace_id::text));
    if exists (
      select 1
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.handle = v_next_handle
         and p.id <> v_target.id
    ) then
      return query select 'handle_taken'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.participants p
     set handle = case when p_set_handle then v_next_handle else p.handle end,
         description = case when p_set_description then v_next_description else p.description end,
         capabilities = case when p_set_capabilities then v_next_caps else p.capabilities end,
         knowledge_domains = case when p_set_knowledge_domains then v_next_domains else p.knowledge_domains end,
         profile_revision = p.profile_revision + 1,
         updated_at = v_now
   where p.workspace_id = v_workspace_id
     and p.id = v_target.id
  returning * into v_target;

  return query
    select
      'ok'::text,
      v_target.id,
      v_target.handle,
      v_target.display_name,
      v_target.kind,
      v_target.role,
      v_target.description,
      v_target.capabilities,
      v_target.knowledge_domains,
      v_target.profile_revision,
      v_target.revoked_at is null;
end;
$$;
alter function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer) owner to nech_knowledge_writer;
revoke all on function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
grant execute on function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer) to nech_tenant;

create or replace function private.is_approval_visible_to_principal(p_workspace_id uuid, p_approval_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.approvals a
     where a.workspace_id = p_workspace_id and a.id = p_approval_id
       and private.is_conversation_member(a.workspace_id,a.conversation_id)
       and private.has_scope('approvals:read')
       and (a.request_id is null or private.has_scope('requests:read')
         or (private.current_principal_kind() = 'human' and private.current_auth_mode() = 'adapter'))
       and (a.handoff_id is null or private.has_scope('handoffs:read')
         or (private.current_principal_kind() = 'human' and private.current_auth_mode() = 'adapter'))
       and (a.artefact_version_id is null or ((private.has_scope('artefacts:read')
         or (private.current_principal_kind() = 'human' and private.current_auth_mode() = 'adapter')) and exists (
         select 1 from public.artefact_versions v join public.artefacts ar on ar.workspace_id = v.workspace_id and ar.id = v.artefact_id
          where v.workspace_id = a.workspace_id and v.id = a.artefact_version_id and ar.conversation_id = a.conversation_id
            and (ar.restricted_to_participant_id is null or ar.restricted_to_participant_id = private.current_participant_id()))))
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_approval_in_member_window(a.workspace_id, private.current_participant_id(), a.id)))
$$;
alter function private.is_approval_visible_to_principal(uuid, uuid) owner to nech_governance_writer;
revoke all on function private.is_approval_visible_to_principal(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_adapter_writer;
grant execute on function private.is_approval_visible_to_principal(uuid, uuid) to nech_tenant;
