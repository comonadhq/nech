do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'nech_billing_writer') then
    create role nech_billing_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;

revoke nech_billing_writer from nech_runtime;
revoke nech_billing_writer from nech_worker_runtime;
grant nech_billing_writer to postgres with inherit true, set true;
grant usage on schema public, private, util to nech_billing_writer;

create table if not exists public.billing_subscriptions (
  workspace_id uuid primary key,
  plan text not null default 'beta',
  status text not null default 'beta_active',
  seats integer not null default 1,
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_subscription_created timestamptz,
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  canceled_at timestamptz,
  expired_at timestamptz,
  last_event_created timestamptz,
  last_event_id text,
  status_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_subscriptions_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint billing_subscriptions_plan_check check (plan in ('beta', 'personal', 'team', 'business')),
  constraint billing_subscriptions_status_check
    check (status in ('beta_active', 'trialing', 'active', 'past_due', 'expired', 'canceled')),
  constraint billing_subscriptions_beta_check check ((plan = 'beta') = (status = 'beta_active')),
  constraint billing_subscriptions_trial_check check (status <> 'trialing' or trial_ends_at is not null),
  constraint billing_subscriptions_grace_check check (
    (status = 'past_due' and grace_ends_at is not null)
    or status = 'expired'
    or (status not in ('past_due', 'expired') and grace_ends_at is null)
  ),
  constraint billing_subscriptions_expired_check check ((status = 'expired') = (expired_at is not null)),
  constraint billing_subscriptions_canceled_check check ((status = 'canceled') = (canceled_at is not null)),
  constraint billing_subscriptions_seats_check check (seats between 1 and 10000),
  constraint billing_subscriptions_customer_check
    check (stripe_customer_id is null or stripe_customer_id ~ '^cus_[A-Za-z0-9]{1,250}$'),
  constraint billing_subscriptions_subscription_check
    check (stripe_subscription_id is null or stripe_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'),
  constraint billing_subscriptions_event_check
    check ((last_event_created is null) = (last_event_id is null)),
  constraint billing_subscriptions_subscription_created_check
    check ((stripe_subscription_id is null) = (stripe_subscription_created is null))
);

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_grace_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_grace_check check (
  (status = 'past_due' and grace_ends_at is not null)
  or status = 'expired'
  or (status not in ('past_due', 'expired') and grace_ends_at is null)
);

create unique index if not exists billing_subscriptions_customer_key
  on public.billing_subscriptions (stripe_customer_id) where stripe_customer_id is not null;
create unique index if not exists billing_subscriptions_subscription_key
  on public.billing_subscriptions (stripe_subscription_id) where stripe_subscription_id is not null;
create index if not exists billing_subscriptions_trial_due_idx
  on public.billing_subscriptions (trial_ends_at) where status = 'trialing';
create index if not exists billing_subscriptions_grace_due_idx
  on public.billing_subscriptions (grace_ends_at) where status = 'past_due';

create table if not exists public.usage_limits (
  workspace_id uuid primary key,
  plan text not null,
  max_contacts integer not null,
  max_live_invitations integer not null,
  max_storage_bytes bigint not null,
  max_monthly_messages integer not null,
  max_active_agents integer not null,
  max_monthly_ai_tokens bigint not null,
  updated_at timestamptz not null default now(),
  constraint usage_limits_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint usage_limits_plan_check check (plan in ('beta', 'personal', 'team', 'business')),
  constraint usage_limits_bounds_check check (
    max_contacts between 0 and 10000
    and max_live_invitations between 0 and 10000
    and max_storage_bytes between 0 and 1099511627776
    and max_monthly_messages between 0 and 100000000
    and max_active_agents between 0 and 100000
    and max_monthly_ai_tokens between 0 and 10000000000
  )
);

create table if not exists public.usage_counters (
  workspace_id uuid not null,
  period_start date not null,
  messages_count bigint not null default 0,
  ai_tokens bigint not null default 0,
  operator_messages bigint not null default 0,
  operator_ai_tokens bigint not null default 0,
  reconciled_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint usage_counters_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint usage_counters_pkey primary key (workspace_id, period_start),
  constraint usage_counters_period_check check (period_start = date_trunc('month', period_start)::date),
  constraint usage_counters_bounds_check
    check (messages_count >= 0 and ai_tokens >= 0 and operator_messages >= 0 and operator_ai_tokens >= 0)
);

create table if not exists public.usage_storage (
  workspace_id uuid primary key,
  used_bytes bigint not null default 0,
  reconciled_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint usage_storage_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint usage_storage_bounds_check check (used_bytes >= 0)
);

create table if not exists private.billing_webhook_events (
  event_id text primary key,
  event_type text not null,
  event_created timestamptz not null,
  payload_sha256 text not null,
  workspace_id uuid,
  outcome text not null default 'pending',
  received_at timestamptz not null default clock_timestamp(),
  constraint billing_webhook_events_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint billing_webhook_events_id_check check (event_id ~ '^evt_[A-Za-z0-9]{1,250}$'),
  constraint billing_webhook_events_type_check check (event_type ~ '^[a-z_]+(\.[a-z_]+){1,4}$' and char_length(event_type) <= 120),
  constraint billing_webhook_events_hash_check check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  constraint billing_webhook_events_outcome_check
    check (outcome in ('pending', 'applied', 'stale', 'ignored', 'unknown_workspace', 'customer_mismatch'))
);

create index if not exists billing_webhook_events_workspace_idx
  on private.billing_webhook_events (workspace_id, event_created desc) where workspace_id is not null;

create table if not exists private.billing_retired_subscriptions (
  stripe_subscription_id text primary key,
  workspace_id uuid not null,
  replaced_by_subscription_id text,
  retired_by_event_id text not null,
  retired_at timestamptz not null default clock_timestamp(),
  constraint billing_retired_subscriptions_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint billing_retired_subscriptions_id_check check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'),
  constraint billing_retired_subscriptions_replacement_check
    check (replaced_by_subscription_id is null
      or (replaced_by_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'
          and replaced_by_subscription_id <> stripe_subscription_id)),
  constraint billing_retired_subscriptions_event_check check (retired_by_event_id ~ '^evt_[A-Za-z0-9]{1,250}$')
);

alter table private.billing_retired_subscriptions alter column replaced_by_subscription_id drop not null;
alter table private.billing_retired_subscriptions drop constraint if exists billing_retired_subscriptions_replacement_check;
alter table private.billing_retired_subscriptions add constraint billing_retired_subscriptions_replacement_check
  check (replaced_by_subscription_id is null
    or (replaced_by_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'
        and replaced_by_subscription_id <> stripe_subscription_id));

create index if not exists billing_retired_subscriptions_workspace_idx
  on private.billing_retired_subscriptions (workspace_id);

alter table public.billing_subscriptions enable row level security;
alter table public.billing_subscriptions force row level security;
alter table public.usage_limits enable row level security;
alter table public.usage_limits force row level security;
alter table public.usage_counters enable row level security;
alter table public.usage_counters force row level security;
alter table public.usage_storage enable row level security;
alter table public.usage_storage force row level security;
alter table private.billing_webhook_events enable row level security;
alter table private.billing_webhook_events force row level security;
alter table private.billing_retired_subscriptions enable row level security;
alter table private.billing_retired_subscriptions force row level security;

revoke all on table public.billing_subscriptions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on table public.usage_limits from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on table public.usage_counters from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on table public.usage_storage from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on table private.billing_webhook_events from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on table private.billing_retired_subscriptions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

grant select on table public.billing_subscriptions to nech_tenant;
grant select on table public.usage_limits to nech_tenant;
grant select on table public.usage_counters to nech_tenant;
grant select on table public.usage_storage to nech_tenant;

drop policy if exists billing_subscriptions_select_human on public.billing_subscriptions;
create policy billing_subscriptions_select_human on public.billing_subscriptions for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'human');
drop policy if exists usage_limits_select_human on public.usage_limits;
create policy usage_limits_select_human on public.usage_limits for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'human');
drop policy if exists usage_counters_select_human on public.usage_counters;
create policy usage_counters_select_human on public.usage_counters for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'human');
drop policy if exists usage_storage_select_human on public.usage_storage;
create policy usage_storage_select_human on public.usage_storage for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'human');

grant select, insert, update on table public.billing_subscriptions to nech_billing_writer;
grant select, insert, update on table public.usage_limits to nech_billing_writer;
grant select, insert, update on table public.usage_counters to nech_billing_writer;
grant select, insert, update on table public.usage_storage to nech_billing_writer;
grant select, insert, update on table private.billing_webhook_events to nech_billing_writer;
grant select, insert on table private.billing_retired_subscriptions to nech_billing_writer;
grant select, insert, update on table private.workspace_connect_limits to nech_billing_writer;
grant select on table public.participants to nech_billing_writer;
grant update (revoked_at, updated_at) on table public.participants to nech_billing_writer;
grant select on table public.contacts to nech_billing_writer;
grant select on table public.invitations to nech_billing_writer;
grant select on table public.artefact_versions to nech_billing_writer;
grant select on table public.messages to nech_billing_writer;
grant select on table private.ai_usage_events to nech_billing_writer;
grant select on table public.conversations to nech_billing_writer;
grant select, update (status, revoked_at, revoked_by_participant_id, revoke_reason, updated_at) on table public.connections to nech_billing_writer;
grant select, update (revoked_at, revoked_by_participant_id, revoke_reason, updated_at) on table private.credentials to nech_billing_writer;
grant select, update (revoked_at, updated_at) on table private.connection_secrets to nech_billing_writer;
grant select, update (revoked_at) on table private.oauth_authorization_codes to nech_billing_writer;
grant select, update (revoked_at, revocation_reason) on table private.oauth_refresh_tokens to nech_billing_writer;
grant select, delete on table private.held_wakes to nech_billing_writer;

drop policy if exists billing_subscriptions_select_billing_writer on public.billing_subscriptions;
create policy billing_subscriptions_select_billing_writer on public.billing_subscriptions for select to nech_billing_writer using (true);
drop policy if exists billing_subscriptions_insert_billing_writer on public.billing_subscriptions;
create policy billing_subscriptions_insert_billing_writer on public.billing_subscriptions for insert to nech_billing_writer with check (true);
drop policy if exists billing_subscriptions_update_billing_writer on public.billing_subscriptions;
create policy billing_subscriptions_update_billing_writer on public.billing_subscriptions for update to nech_billing_writer using (true) with check (true);
drop policy if exists usage_limits_select_billing_writer on public.usage_limits;
create policy usage_limits_select_billing_writer on public.usage_limits for select to nech_billing_writer using (true);
drop policy if exists usage_limits_insert_billing_writer on public.usage_limits;
create policy usage_limits_insert_billing_writer on public.usage_limits for insert to nech_billing_writer with check (true);
drop policy if exists usage_limits_update_billing_writer on public.usage_limits;
create policy usage_limits_update_billing_writer on public.usage_limits for update to nech_billing_writer using (true) with check (true);
drop policy if exists usage_counters_select_billing_writer on public.usage_counters;
create policy usage_counters_select_billing_writer on public.usage_counters for select to nech_billing_writer using (true);
drop policy if exists usage_counters_insert_billing_writer on public.usage_counters;
create policy usage_counters_insert_billing_writer on public.usage_counters for insert to nech_billing_writer with check (true);
drop policy if exists usage_counters_update_billing_writer on public.usage_counters;
create policy usage_counters_update_billing_writer on public.usage_counters for update to nech_billing_writer using (true) with check (true);
drop policy if exists usage_storage_select_billing_writer on public.usage_storage;
create policy usage_storage_select_billing_writer on public.usage_storage for select to nech_billing_writer using (true);
drop policy if exists usage_storage_insert_billing_writer on public.usage_storage;
create policy usage_storage_insert_billing_writer on public.usage_storage for insert to nech_billing_writer with check (true);
drop policy if exists usage_storage_update_billing_writer on public.usage_storage;
create policy usage_storage_update_billing_writer on public.usage_storage for update to nech_billing_writer using (true) with check (true);
drop policy if exists billing_webhook_events_select_billing_writer on private.billing_webhook_events;
create policy billing_webhook_events_select_billing_writer on private.billing_webhook_events for select to nech_billing_writer using (true);
drop policy if exists billing_webhook_events_insert_billing_writer on private.billing_webhook_events;
create policy billing_webhook_events_insert_billing_writer on private.billing_webhook_events for insert to nech_billing_writer with check (true);
drop policy if exists billing_webhook_events_update_billing_writer on private.billing_webhook_events;
create policy billing_webhook_events_update_billing_writer on private.billing_webhook_events for update to nech_billing_writer using (true) with check (true);
drop policy if exists workspace_connect_limits_select_billing_writer on private.workspace_connect_limits;
create policy workspace_connect_limits_select_billing_writer on private.workspace_connect_limits for select to nech_billing_writer using (true);
drop policy if exists workspace_connect_limits_insert_billing_writer on private.workspace_connect_limits;
create policy workspace_connect_limits_insert_billing_writer on private.workspace_connect_limits for insert to nech_billing_writer with check (true);
drop policy if exists workspace_connect_limits_update_billing_writer on private.workspace_connect_limits;
create policy workspace_connect_limits_update_billing_writer on private.workspace_connect_limits for update to nech_billing_writer using (true) with check (true);
drop policy if exists participants_select_billing_writer on public.participants;
create policy participants_select_billing_writer on public.participants for select to nech_billing_writer using (true);
drop policy if exists contacts_select_billing_writer on public.contacts;
create policy contacts_select_billing_writer on public.contacts for select to nech_billing_writer using (true);
drop policy if exists invitations_select_billing_writer on public.invitations;
create policy invitations_select_billing_writer on public.invitations for select to nech_billing_writer using (true);
drop policy if exists artefact_versions_select_billing_writer on public.artefact_versions;
create policy artefact_versions_select_billing_writer on public.artefact_versions for select to nech_billing_writer using (true);
drop policy if exists billing_retired_subscriptions_select_billing_writer on private.billing_retired_subscriptions;
create policy billing_retired_subscriptions_select_billing_writer on private.billing_retired_subscriptions for select to nech_billing_writer using (true);
drop policy if exists billing_retired_subscriptions_insert_billing_writer on private.billing_retired_subscriptions;
create policy billing_retired_subscriptions_insert_billing_writer on private.billing_retired_subscriptions for insert to nech_billing_writer with check (true);
drop policy if exists participants_update_billing_writer on public.participants;
create policy participants_update_billing_writer on public.participants for update to nech_billing_writer using (true) with check (true);
drop policy if exists messages_select_billing_writer on public.messages;
create policy messages_select_billing_writer on public.messages for select to nech_billing_writer using (true);
drop policy if exists ai_usage_events_select_billing_writer on private.ai_usage_events;
create policy ai_usage_events_select_billing_writer on private.ai_usage_events for select to nech_billing_writer using (true);
drop policy if exists conversations_select_billing_writer on public.conversations;
create policy conversations_select_billing_writer on public.conversations for select to nech_billing_writer using (true);
drop policy if exists connections_select_billing_writer on public.connections;
create policy connections_select_billing_writer on public.connections for select to nech_billing_writer using (true);
drop policy if exists connections_update_billing_writer on public.connections;
create policy connections_update_billing_writer on public.connections for update to nech_billing_writer using (true) with check (true);
drop policy if exists credentials_select_billing_writer on private.credentials;
create policy credentials_select_billing_writer on private.credentials for select to nech_billing_writer using (true);
drop policy if exists credentials_update_billing_writer on private.credentials;
create policy credentials_update_billing_writer on private.credentials for update to nech_billing_writer using (true) with check (true);
drop policy if exists connection_secrets_select_billing_writer on private.connection_secrets;
create policy connection_secrets_select_billing_writer on private.connection_secrets for select to nech_billing_writer using (true);
drop policy if exists connection_secrets_update_billing_writer on private.connection_secrets;
create policy connection_secrets_update_billing_writer on private.connection_secrets for update to nech_billing_writer using (true) with check (true);
drop policy if exists oauth_authorization_codes_select_billing_writer on private.oauth_authorization_codes;
create policy oauth_authorization_codes_select_billing_writer on private.oauth_authorization_codes for select to nech_billing_writer using (true);
drop policy if exists oauth_authorization_codes_update_billing_writer on private.oauth_authorization_codes;
create policy oauth_authorization_codes_update_billing_writer on private.oauth_authorization_codes for update to nech_billing_writer using (true) with check (true);
drop policy if exists oauth_refresh_tokens_select_billing_writer on private.oauth_refresh_tokens;
create policy oauth_refresh_tokens_select_billing_writer on private.oauth_refresh_tokens for select to nech_billing_writer using (true);
drop policy if exists oauth_refresh_tokens_update_billing_writer on private.oauth_refresh_tokens;
create policy oauth_refresh_tokens_update_billing_writer on private.oauth_refresh_tokens for update to nech_billing_writer using (true) with check (true);
drop policy if exists held_wakes_select_billing_writer on private.held_wakes;
create policy held_wakes_select_billing_writer on private.held_wakes for select to nech_billing_writer using (true);
drop policy if exists held_wakes_delete_billing_writer on private.held_wakes;
create policy held_wakes_delete_billing_writer on private.held_wakes for delete to nech_billing_writer using (true);

create or replace function private.billing_plan_catalog()
returns table (
  plan text,
  monthly_price_pence integer,
  annual_discount_percent integer,
  included_seats integer,
  extra_seat_pence integer,
  max_contacts integer,
  max_live_invitations integer,
  max_storage_bytes bigint,
  max_monthly_messages integer,
  max_active_agents integer,
  max_monthly_ai_tokens bigint
)
language sql immutable set search_path = '' as $$
  select * from (values
    ('beta'::text, 0, 0, 1, 0, 25, 50, 1073741824::bigint, 10000, 10, 250000::bigint),
    ('personal'::text, 1900, 20, 1, 0, 50, 100, 10737418240::bigint, 50000, 25, 1000000::bigint),
    ('team'::text, 4900, 20, 5, 1000, 250, 500, 107374182400::bigint, 250000, 100, 5000000::bigint),
    ('business'::text, 19900, 20, 20, 1500, 1000, 2000, 1099511627776::bigint, 1000000, 500, 25000000::bigint)
  ) as c(plan, monthly_price_pence, annual_discount_percent, included_seats, extra_seat_pence, max_contacts,
    max_live_invitations, max_storage_bytes, max_monthly_messages, max_active_agents, max_monthly_ai_tokens)
$$;

create or replace function private.record_billing_audit(p_ws uuid, p_actor uuid, p_event text, p_meta jsonb)
returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.audit_events (workspace_id, actor_participant_id, actor_kind, event_type, entity_type, entity_id, metadata)
  values (p_ws, p_actor, case when p_actor is null then 'system_worker' else 'participant' end, p_event, 'workspace', p_ws,
    coalesce(p_meta, '{}'::jsonb))
$$;

create or replace function private.billing_period_of(p_at timestamptz)
returns date
language sql immutable set search_path = '' as $$
  select pg_catalog.date_trunc('month', p_at at time zone 'UTC')::date
$$;

create or replace function private.billing_period_start()
returns date
language sql stable set search_path = '' as $$
  select private.billing_period_of(pg_catalog.now())
$$;

create or replace function private.billing_caller_class()
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when r.rolsuper or r.rolbypassrls then 'operator'
    when r.rolname in ('nech_worker', 'nech_worker_runtime') then 'worker'
    else 'tenant'
  end
    from pg_catalog.pg_roles r
   where r.rolname = case pg_catalog.current_setting('role')
     when 'none' then session_user::text
     else pg_catalog.current_setting('role')
   end
$$;

create or replace function private.billing_effective_status(p_workspace_id uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when s.status = 'trialing' and s.trial_ends_at <= pg_catalog.clock_timestamp() then 'expired'
      when s.status = 'past_due' and s.grace_ends_at <= pg_catalog.clock_timestamp() then 'expired'
      else s.status
    end
      from public.billing_subscriptions s
     where s.workspace_id = p_workspace_id
  ), 'beta_active')
$$;

create or replace function private.is_workspace_writable(p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select private.billing_effective_status(p_workspace_id) in ('beta_active', 'trialing', 'active', 'past_due')
$$;

create or replace function private.billing_limits(p_workspace_id uuid)
returns table (
  plan text,
  max_contacts integer,
  max_live_invitations integer,
  max_storage_bytes bigint,
  max_monthly_messages integer,
  max_active_agents integer,
  max_monthly_ai_tokens bigint
)
language sql stable security definer set search_path = '' as $$
  select coalesce(l.plan, c.plan), coalesce(l.max_contacts, c.max_contacts),
         coalesce(l.max_live_invitations, c.max_live_invitations), coalesce(l.max_storage_bytes, c.max_storage_bytes),
         coalesce(l.max_monthly_messages, c.max_monthly_messages), coalesce(l.max_active_agents, c.max_active_agents),
         coalesce(l.max_monthly_ai_tokens, c.max_monthly_ai_tokens)
    from private.billing_plan_catalog() c
    left join public.usage_limits l on l.workspace_id = p_workspace_id
   where c.plan = 'beta'
$$;

create or replace function private.raise_quota_exceeded(p_dimension text, p_value bigint, p_limit bigint)
returns void
language plpgsql volatile set search_path = '' as $$
begin
  raise exception 'quota_exceeded:%:%:%', p_dimension, p_value, p_limit using errcode = 'NB402';
end $$;

create or replace function private.assert_workspace_writable(p_workspace_id uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text;
begin
  if private.billing_caller_class() <> 'tenant' then
    return;
  end if;
  v_status := private.billing_effective_status(p_workspace_id);
  if v_status not in ('beta_active', 'trialing', 'active', 'past_due') then
    raise exception 'workspace_read_only:%', v_status using errcode = 'NB402';
  end if;
end $$;

create or replace function private.assert_billing_capacity(p_workspace_id uuid, p_dimension text, p_amount bigint)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limits record;
  v_used bigint;
begin
  if private.billing_caller_class() = 'operator' then
    return;
  end if;
  perform private.assert_workspace_writable(p_workspace_id);
  select * into v_limits from private.billing_limits(p_workspace_id);
  if p_dimension = 'storage' then
    select coalesce((select u.used_bytes from public.usage_storage u where u.workspace_id = p_workspace_id), 0)
      into v_used;
    if v_used + greatest(coalesce(p_amount, 0), 0) > v_limits.max_storage_bytes then
      perform private.raise_quota_exceeded('storage', v_used + greatest(coalesce(p_amount, 0), 0), v_limits.max_storage_bytes);
    end if;
  elsif p_dimension = 'ai_tokens' then
    select coalesce((select u.ai_tokens from public.usage_counters u
       where u.workspace_id = p_workspace_id and u.period_start = private.billing_period_start()), 0)
      into v_used;
    if v_used >= v_limits.max_monthly_ai_tokens then
      perform private.raise_quota_exceeded('ai_tokens', v_used, v_limits.max_monthly_ai_tokens);
    end if;
  else
    raise exception 'invalid billing dimension' using errcode = '22023';
  end if;
end $$;

create or replace function private.billing_requested_mode()
returns text
language sql stable set search_path = '' as $$
  select case pg_catalog.current_setting('nech.billing_mode', true) when 'paid' then 'paid' else 'beta' end
$$;

create or replace function private.sync_workspace_plan_limits(p_workspace_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_plan text;
  v_cat record;
begin
  perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(p_workspace_id::text));
  perform 1 from private.workspace_connect_limits l where l.workspace_id = p_workspace_id for update;
  select s.plan into v_plan from public.billing_subscriptions s where s.workspace_id = p_workspace_id for update;
  select * into strict v_cat from private.billing_plan_catalog() c where c.plan = coalesce(v_plan, 'beta');
  insert into private.workspace_connect_limits as l (workspace_id, max_contacts, max_pending_invitations,
    ceiling_contacts, ceiling_pending_invitations, updated_at)
    values (p_workspace_id, v_cat.max_contacts, v_cat.max_live_invitations, v_cat.max_contacts,
      v_cat.max_live_invitations, pg_catalog.clock_timestamp())
    on conflict (workspace_id) do update set
      max_contacts = case when l.max_contacts >= l.ceiling_contacts then excluded.ceiling_contacts
        else least(l.max_contacts, excluded.ceiling_contacts) end,
      max_pending_invitations = case when l.max_pending_invitations >= l.ceiling_pending_invitations
        then excluded.ceiling_pending_invitations
        else least(l.max_pending_invitations, excluded.ceiling_pending_invitations) end,
      ceiling_contacts = excluded.ceiling_contacts,
      ceiling_pending_invitations = excluded.ceiling_pending_invitations,
      updated_at = excluded.updated_at
    where l.ceiling_contacts is distinct from excluded.ceiling_contacts
       or l.ceiling_pending_invitations is distinct from excluded.ceiling_pending_invitations;
  insert into public.usage_limits as u (workspace_id, plan, max_contacts, max_live_invitations, max_storage_bytes,
    max_monthly_messages, max_active_agents, max_monthly_ai_tokens, updated_at)
    values (p_workspace_id, v_cat.plan, v_cat.max_contacts, v_cat.max_live_invitations, v_cat.max_storage_bytes,
      v_cat.max_monthly_messages, v_cat.max_active_agents, v_cat.max_monthly_ai_tokens, pg_catalog.clock_timestamp())
    on conflict (workspace_id) do update set plan = excluded.plan, max_contacts = excluded.max_contacts,
      max_live_invitations = excluded.max_live_invitations, max_storage_bytes = excluded.max_storage_bytes,
      max_monthly_messages = excluded.max_monthly_messages, max_active_agents = excluded.max_active_agents,
      max_monthly_ai_tokens = excluded.max_monthly_ai_tokens, updated_at = excluded.updated_at
    where u.plan is distinct from excluded.plan;
end $$;

create or replace function private.provision_workspace_billing(p_workspace_id uuid, p_mode text)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_workspace_id is null or p_mode is null or p_mode not in ('beta', 'paid') then
    raise exception 'invalid provision_workspace_billing arguments' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(p_workspace_id::text));
  insert into public.billing_subscriptions (workspace_id, plan, status, trial_ends_at)
    values (p_workspace_id,
      case p_mode when 'paid' then 'personal' else 'beta' end,
      case p_mode when 'paid' then 'trialing' else 'beta_active' end,
      case p_mode when 'paid' then pg_catalog.now() + interval '14 days' end)
    on conflict (workspace_id) do nothing;
  insert into public.usage_storage (workspace_id) values (p_workspace_id) on conflict (workspace_id) do nothing;
  perform private.sync_workspace_plan_limits(p_workspace_id);
end $$;

create or replace function private.billing_provision_workspace_fallback()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.billing_subscriptions s where s.workspace_id = new.id) then
    perform private.provision_workspace_billing(new.id, 'beta');
  end if;
  return null;
end $$;

create or replace function private.billing_terminal_columns(p_table text)
returns text[]
language sql immutable set search_path = '' as $$
  select case p_table
    when 'adapter_bindings' then array['status', 'revoked_at', 'revoked_by_participant_id']
    when 'adapters' then array['status', 'disabled_at', 'version', 'updated_by_participant_id']
    when 'approvals' then array['status', 'decided_at', 'terminal_at']
    when 'artefact_versions' then array['revoked_at', 'revoked_by_participant_id', 'revoke_reason']
    when 'artefacts' then array['revoked_at', 'revoked_by_participant_id', 'revoke_reason']
    when 'connections' then array['status', 'revoked_at', 'revoked_by_participant_id', 'revoke_reason']
    when 'connection_secrets' then array['revoked_at']
    when 'contacts' then array['status', 'blocked_at', 'blocked_by_participant_id', 'revoked_at',
      'revoked_by_participant_id', 'revoke_reason']
    when 'conversation_members' then array['revoked_at', 'removal_reason']
    when 'credentials' then array['revoked_at', 'revoked_by_participant_id', 'revoke_reason']
    when 'handoffs' then array['status', 'closed_at', 'latest_message_id']
    when 'invitations' then array['revoked_at', 'revoked_by_participant_id']
    when 'knowledge_requests' then array['status', 'terminal_at', 'expiry_trigger']
    when 'memory_records' then array['status', 'terminal_at', 'current_version']
    when 'oauth_authorization_codes' then array['revoked_at', 'consumed_at']
    when 'participants' then array['revoked_at']
    when 'requests' then array['status', 'awaiting', 'terminal_at', 'transition_count', 'claim_lease_token',
      'claim_lease_expires_at']
    when 'workspace_invites' then array['revoked_at']
    else array[]::text[]
  end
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
    select coalesce(pg_catalog.array_agg(n.key), '{}') into v_changed
      from pg_catalog.jsonb_each(v_new) n
     where n.key <> 'updated_at' and n.value is distinct from v_old -> n.key;
    if pg_catalog.cardinality(v_changed) = 0
       or (tg_table_name = 'conversations' and v_changed = array['last_sequence']
           and (v_new ->> 'last_sequence')::bigint = (v_old ->> 'last_sequence')::bigint + 1)
       or (tg_table_name = 'conversations' and v_changed = array['archived_at'] and v_old ->> 'archived_at' is null)
       or (tg_table_name = 'conversation_members' and v_changed = array['last_read_sequence'])
       or (tg_table_name = 'credentials' and v_changed = array['expires_at'] and v_new ->> 'expires_at' is not null
           and (v_old ->> 'expires_at' is null
                or (v_new ->> 'expires_at')::timestamptz <= (v_old ->> 'expires_at')::timestamptz))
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

create or replace function private.billing_check_sequence_bump()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.billing_caller_class() = 'operator' or private.is_workspace_writable(new.workspace_id) then
    return null;
  end if;
  if not exists (select 1 from public.messages m
                  where m.workspace_id = new.workspace_id and m.conversation_id = new.id
                    and m.sequence = new.last_sequence) then
    raise exception 'workspace_read_only:sequence_without_message' using errcode = 'NB402';
  end if;
  return null;
end $$;

create or replace function private.billing_meter_ai_tokens()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.billing_caller_class() = 'operator' then
    insert into public.usage_counters as u (workspace_id, period_start, operator_ai_tokens)
      values (new.workspace_id, private.billing_period_of(coalesce(new.created_at, pg_catalog.now())), new.input_tokens::bigint + new.output_tokens::bigint)
      on conflict (workspace_id, period_start) do update
        set operator_ai_tokens = u.operator_ai_tokens + excluded.operator_ai_tokens,
          updated_at = pg_catalog.clock_timestamp();
    return null;
  end if;
  insert into public.usage_counters as u (workspace_id, period_start, ai_tokens)
    values (new.workspace_id, private.billing_period_of(coalesce(new.created_at, pg_catalog.now())), new.input_tokens::bigint + new.output_tokens::bigint)
    on conflict (workspace_id, period_start) do update
      set ai_tokens = u.ai_tokens + excluded.ai_tokens, updated_at = pg_catalog.clock_timestamp();
  return null;
end $$;

create or replace function private.reconcile_workspace_usage_counters(p_workspace_id uuid, p_month_start date)
returns table (outcome text, messages_count bigint, ai_tokens bigint)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_from timestamptz;
  v_to timestamptz;
begin
  if p_workspace_id is null or p_month_start is null
     or p_month_start <> pg_catalog.date_trunc('month', p_month_start)::date then
    outcome := 'invalid_input'; return next; return;
  end if;
  v_from := p_month_start::timestamp at time zone 'UTC';
  v_to := (p_month_start + interval '1 month')::timestamp at time zone 'UTC';
  insert into public.usage_counters (workspace_id, period_start) values (p_workspace_id, p_month_start)
    on conflict (workspace_id, period_start) do nothing;
  perform 1 from public.usage_counters u
   where u.workspace_id = p_workspace_id and u.period_start = p_month_start for update;
  update public.usage_counters u
     set messages_count = greatest((select pg_catalog.count(*) from public.messages m
                                     where m.workspace_id = p_workspace_id
                                       and m.posted_at >= v_from and m.posted_at < v_to) - u.operator_messages, 0),
         ai_tokens = greatest((select coalesce(sum(e.input_tokens::bigint + e.output_tokens::bigint), 0)::bigint
                                 from private.ai_usage_events e
                                where e.workspace_id = p_workspace_id
                                  and e.created_at >= v_from and e.created_at < v_to) - u.operator_ai_tokens, 0),
         reconciled_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
   where u.workspace_id = p_workspace_id and u.period_start = p_month_start
  returning u.messages_count, u.ai_tokens
    into reconcile_workspace_usage_counters.messages_count, reconcile_workspace_usage_counters.ai_tokens;
  outcome := 'reconciled'; return next;
end $$;

create or replace function private.reconcile_storage_usage_in_tx(p_workspace_id uuid)
returns table (outcome text, used_bytes bigint)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_workspace_id is null then
    outcome := 'invalid_input'; return next; return;
  end if;
  insert into public.usage_storage (workspace_id) values (p_workspace_id) on conflict (workspace_id) do nothing;
  perform 1 from public.usage_storage u where u.workspace_id = p_workspace_id for update;
  update public.usage_storage u
     set used_bytes = (select coalesce(sum(av.size_bytes), 0)::bigint from public.artefact_versions av
                        where av.workspace_id = p_workspace_id and av.storage_deleted_at is null),
         reconciled_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
   where u.workspace_id = p_workspace_id
  returning u.used_bytes into reconcile_storage_usage_in_tx.used_bytes;
  outcome := 'reconciled'; return next;
end $$;

drop function if exists private.get_billing_summary_in_tx();

create or replace function private.get_billing_summary_in_tx()
returns table (
  outcome text, plan text, status text, effective_status text, writable boolean, seats integer,
  trial_ends_at timestamptz, grace_ends_at timestamptz, current_period_end timestamptz, has_customer boolean,
  has_live_subscription boolean, period_start date, max_contacts integer, max_live_invitations integer,
  max_storage_bytes bigint, max_monthly_messages integer, max_active_agents integer, max_monthly_ai_tokens bigint,
  contacts bigint, live_invitations bigint, storage_bytes bigint, monthly_messages bigint,
  active_agents bigint, monthly_ai_tokens bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
begin
  if w is null or private.current_principal_kind() is distinct from 'human' then
    outcome := 'forbidden'; return next; return;
  end if;
  return query
    select 'ok'::text, coalesce(s.plan, 'beta'), coalesce(s.status, 'beta_active'), private.billing_effective_status(w),
      private.is_workspace_writable(w), coalesce(s.seats, 1), s.trial_ends_at, s.grace_ends_at, s.current_period_end,
      s.stripe_customer_id is not null,
      (s.stripe_subscription_id is not null and s.status <> 'canceled'),
      private.billing_period_start(),
      l.max_contacts, l.max_live_invitations, l.max_storage_bytes, l.max_monthly_messages, l.max_active_agents,
      l.max_monthly_ai_tokens,
      (select pg_catalog.count(*) from public.contacts c where c.workspace_id = w and c.status <> 'revoked'),
      (select pg_catalog.count(*) from public.invitations i where i.workspace_id = w and i.revoked_at is null
         and i.redeemed_at is null and i.expires_at > pg_catalog.clock_timestamp()),
      coalesce((select u.used_bytes from public.usage_storage u where u.workspace_id = w), 0),
      coalesce((select u.messages_count from public.usage_counters u where u.workspace_id = w
         and u.period_start = private.billing_period_start()), 0),
      (select pg_catalog.count(*) from public.participants p where p.workspace_id = w
         and p.kind in ('agent', 'service') and p.revoked_at is null),
      coalesce((select u.ai_tokens from public.usage_counters u where u.workspace_id = w
         and u.period_start = private.billing_period_start()), 0)
      from private.billing_limits(w) l
      left join public.billing_subscriptions s on s.workspace_id = w;
end $$;

create or replace function private.attach_billing_customer_in_tx(p_stripe_customer_id text)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  v_current text;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin() then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_stripe_customer_id is null or p_stripe_customer_id !~ '^cus_[A-Za-z0-9]{1,250}$' then
    outcome := 'invalid_input'; return next; return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(w::text));
  select s.stripe_customer_id into v_current from public.billing_subscriptions s where s.workspace_id = w for update;
  if not found then
    perform private.provision_workspace_billing(w, 'beta');
    v_current := null;
  end if;
  if v_current is not null then
    outcome := case when v_current = p_stripe_customer_id then 'unchanged' else 'conflict' end;
    return next; return;
  end if;
  begin
    update public.billing_subscriptions s set stripe_customer_id = p_stripe_customer_id,
      updated_at = pg_catalog.clock_timestamp() where s.workspace_id = w;
  exception when unique_violation then
    outcome := 'conflict'; return next; return;
  end;
  perform private.record_billing_audit(w, actor, 'billing.customer_attached', '{}'::jsonb);
  outcome := 'attached'; return next;
end $$;

drop function if exists private.apply_billing_webhook_event_in_tx(text, text, timestamptz, text, uuid, text, text, text, text, integer, timestamptz, timestamptz);

create or replace function private.apply_billing_webhook_event_in_tx(
  p_event_id text, p_event_type text, p_event_created timestamptz, p_payload_sha256 text, p_kind text,
  p_workspace_id uuid, p_stripe_customer_id text, p_stripe_subscription_id text, p_subscription_created timestamptz,
  p_plan text, p_status text, p_seats integer, p_trial_ends_at timestamptz, p_current_period_end timestamptz)
returns table (outcome text, workspace_id uuid, plan text, status text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_existing private.billing_webhook_events%rowtype;
  v_ws uuid := p_workspace_id;
  v_sub public.billing_subscriptions%rowtype;
  v_grace timestamptz;
  v_inserted boolean;
  v_replaces boolean := false;
  v_plan text;
  v_seats integer;
  v_rank constant text[] := array['beta_active', 'trialing', 'active', 'past_due', 'expired', 'canceled'];
begin
  if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9]{1,250}$'
     or p_event_type is null or p_event_type !~ '^[a-z_]+(\.[a-z_]+){1,4}$' or char_length(p_event_type) > 120
     or p_event_created is null or p_payload_sha256 is null or p_payload_sha256 !~ '^[a-f0-9]{64}$'
     or (p_workspace_id is null and p_stripe_customer_id is null)
     or (p_stripe_customer_id is not null and p_stripe_customer_id !~ '^cus_[A-Za-z0-9]{1,250}$')
     or p_stripe_subscription_id is null or p_stripe_subscription_id !~ '^sub_[A-Za-z0-9]{1,250}$'
     or p_subscription_created is null
     or p_kind is null or p_kind not in ('subscription', 'deletion')
     or (p_kind = 'subscription' and (p_plan is null or p_plan not in ('personal', 'team', 'business')
         or p_status is null or p_status not in ('trialing', 'active', 'past_due', 'expired', 'canceled')
         or p_seats is null or p_seats not between 1 and 10000))
     or (p_kind = 'deletion' and (p_plan is not null or p_seats is not null or p_status is distinct from 'canceled')) then
    outcome := 'invalid_input'; return next; return;
  end if;

  insert into private.billing_webhook_events (event_id, event_type, event_created, payload_sha256)
    values (p_event_id, p_event_type, p_event_created, p_payload_sha256)
    on conflict on constraint billing_webhook_events_pkey do nothing
    returning true into v_inserted;
  if v_inserted is null then
    select * into strict v_existing from private.billing_webhook_events e where e.event_id = p_event_id;
    outcome := case when v_existing.payload_sha256 = p_payload_sha256 then 'duplicate' else 'conflict' end;
    workspace_id := v_existing.workspace_id;
    return next; return;
  end if;

  if v_ws is null then
    select s.workspace_id into v_ws from public.billing_subscriptions s where s.stripe_customer_id = p_stripe_customer_id;
  end if;
  if v_ws is null or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    update private.billing_webhook_events e set outcome = 'unknown_workspace' where e.event_id = p_event_id;
    outcome := 'unknown_workspace'; return next; return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(v_ws::text));
  perform 1 from private.workspace_connect_limits l where l.workspace_id = v_ws for update;
  select * into v_sub from public.billing_subscriptions s where s.workspace_id = v_ws for update;
  if not found then
    perform private.provision_workspace_billing(v_ws, 'beta');
    select * into strict v_sub from public.billing_subscriptions s where s.workspace_id = v_ws for update;
  end if;
  workspace_id := v_ws;

  if p_stripe_customer_id is not null and v_sub.stripe_customer_id is not null
     and v_sub.stripe_customer_id <> p_stripe_customer_id then
    update private.billing_webhook_events e set outcome = 'customer_mismatch', workspace_id = v_ws where e.event_id = p_event_id;
    outcome := 'customer_mismatch'; plan := v_sub.plan; status := v_sub.status; return next; return;
  end if;

  if exists (select 1 from private.billing_retired_subscriptions r
              where r.stripe_subscription_id = p_stripe_subscription_id)
     or (v_sub.stripe_subscription_id is not null and v_sub.stripe_subscription_id <> p_stripe_subscription_id
         and (p_subscription_created, p_stripe_subscription_id)
             < (v_sub.stripe_subscription_created, v_sub.stripe_subscription_id))
     or (v_sub.stripe_subscription_id is null and p_kind = 'deletion' and v_sub.plan = 'beta') then
    if v_sub.stripe_subscription_id is distinct from p_stripe_subscription_id then
      insert into private.billing_retired_subscriptions (stripe_subscription_id, workspace_id,
          replaced_by_subscription_id, retired_by_event_id)
        values (p_stripe_subscription_id, v_ws, v_sub.stripe_subscription_id, p_event_id)
        on conflict (stripe_subscription_id) do nothing;
    end if;
    update private.billing_webhook_events e set outcome = 'ignored', workspace_id = v_ws where e.event_id = p_event_id;
    perform private.record_billing_audit(v_ws, null, 'billing.webhook_ignored',
      pg_catalog.jsonb_build_object('eventId', p_event_id, 'subscriptionId', p_stripe_subscription_id,
        'currentSubscriptionId', v_sub.stripe_subscription_id, 'status', p_status));
    outcome := 'ignored'; plan := v_sub.plan; status := v_sub.status; return next; return;
  end if;

  v_replaces := v_sub.stripe_subscription_id is not null and v_sub.stripe_subscription_id <> p_stripe_subscription_id;

  if not v_replaces and v_sub.last_event_created is not null and (p_event_created < v_sub.last_event_created
     or (p_event_created = v_sub.last_event_created
         and (pg_catalog.array_position(v_rank, p_status), p_event_id)
             <= (pg_catalog.array_position(v_rank, v_sub.status), v_sub.last_event_id))) then
    update private.billing_webhook_events e set outcome = 'stale', workspace_id = v_ws where e.event_id = p_event_id;
    perform private.record_billing_audit(v_ws, null, 'billing.webhook_stale',
      pg_catalog.jsonb_build_object('eventId', p_event_id, 'status', p_status, 'currentStatus', v_sub.status));
    outcome := 'stale'; plan := v_sub.plan; status := v_sub.status; return next; return;
  end if;

  if v_replaces then
    insert into private.billing_retired_subscriptions (stripe_subscription_id, workspace_id,
        replaced_by_subscription_id, retired_by_event_id)
      values (v_sub.stripe_subscription_id, v_ws, p_stripe_subscription_id, p_event_id)
      on conflict (stripe_subscription_id) do nothing;
  end if;

  v_plan := coalesce(p_plan, v_sub.plan);
  v_seats := coalesce(p_seats, v_sub.seats);
  v_grace := case
    when p_status = 'past_due' then
      case when not v_replaces and v_sub.grace_ends_at is not null
        then v_sub.grace_ends_at
        else p_event_created + interval '7 days' end
    when p_status = 'expired' and not v_replaces then v_sub.grace_ends_at
    else null
  end;

  begin
    update public.billing_subscriptions s set
      plan = v_plan,
      status = p_status,
      seats = v_seats,
      stripe_customer_id = coalesce(s.stripe_customer_id, p_stripe_customer_id),
      stripe_subscription_id = p_stripe_subscription_id,
      stripe_subscription_created = p_subscription_created,
      trial_ends_at = case when p_status = 'trialing'
        then coalesce(p_trial_ends_at, s.trial_ends_at, p_event_created + interval '14 days') else p_trial_ends_at end,
      current_period_end = coalesce(p_current_period_end, case when p_kind = 'deletion' then s.current_period_end end),
      grace_ends_at = v_grace,
      canceled_at = case when p_status = 'canceled' then coalesce(case when v_replaces then null else s.canceled_at end,
        p_event_created) end,
      expired_at = case when p_status = 'expired' then coalesce(case when v_replaces then null else s.expired_at end,
        p_event_created) end,
      last_event_created = p_event_created,
      last_event_id = p_event_id,
      status_changed_at = case when s.status is distinct from p_status then pg_catalog.clock_timestamp() else s.status_changed_at end,
      updated_at = pg_catalog.clock_timestamp()
     where s.workspace_id = v_ws;
  exception when unique_violation then
    update private.billing_webhook_events e set outcome = 'customer_mismatch', workspace_id = v_ws where e.event_id = p_event_id;
    outcome := 'customer_mismatch'; plan := v_sub.plan; status := v_sub.status; return next; return;
  end;

  perform private.sync_workspace_plan_limits(v_ws);
  update private.billing_webhook_events e set outcome = 'applied', workspace_id = v_ws where e.event_id = p_event_id;
  perform private.record_billing_audit(v_ws, null, 'billing.subscription_updated',
    pg_catalog.jsonb_build_object('eventId', p_event_id, 'plan', v_plan, 'status', p_status,
      'previousPlan', v_sub.plan, 'previousStatus', v_sub.status, 'subscriptionId', p_stripe_subscription_id,
      'replacedSubscriptionId', case when v_replaces then v_sub.stripe_subscription_id end));
  outcome := 'applied'; plan := v_plan; status := p_status; return next;
end $$;

create or replace function private.sweep_billing_subscriptions_in_tx(p_limit integer)
returns table (outcome text, expired_count integer)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_row record;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    outcome := 'invalid_input'; expired_count := 0; return next; return;
  end if;
  expired_count := 0;
  for v_row in
    select s.workspace_id, s.status from public.billing_subscriptions s
     where (s.status = 'trialing' and s.trial_ends_at <= v_now)
        or (s.status = 'past_due' and s.grace_ends_at <= v_now)
     order by s.workspace_id
     limit p_limit
     for update skip locked
  loop
    update public.billing_subscriptions s set status = 'expired', expired_at = v_now,
      status_changed_at = v_now, updated_at = v_now where s.workspace_id = v_row.workspace_id;
    perform private.record_billing_audit(v_row.workspace_id, null, 'billing.subscription_expired',
      pg_catalog.jsonb_build_object('previousStatus', v_row.status));
    expired_count := expired_count + 1;
  end loop;
  outcome := 'swept'; return next;
end $$;

create or replace function private.revoke_agent_participant_in_tx(
  p_workspace_id uuid, p_actor_participant_id uuid, p_participant_id uuid)
returns table (outcome text, participant_id uuid, revoked_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  v_target public.participants%rowtype;
  v_conns uuid[];
  v_now timestamptz;
  v_conn uuid;
begin
  if w is null or actor is null or p_workspace_id is distinct from w or p_actor_participant_id is distinct from actor
     or private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin() then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_participant_id is null then
    outcome := 'invalid_input'; return next; return;
  end if;
  select pg_catalog.array_agg(c.id order by c.id) into v_conns from public.connections c
   where c.workspace_id = w and c.participant_id = p_participant_id;
  v_conns := coalesce(v_conns, '{}'::uuid[]);
  perform 1 from private.oauth_authorization_codes o
   where o.workspace_id = w and o.connection_id = any (v_conns) and o.revoked_at is null and o.consumed_at is null
   order by o.code_hash for update;
  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(f.family_id::text))
    from (select distinct r.family_id from private.oauth_refresh_tokens r
           where r.workspace_id = w and r.connection_id = any (v_conns) and r.revoked_at is null
           order by r.family_id) f;
  perform 1 from private.oauth_refresh_tokens r
   where r.workspace_id = w and r.connection_id = any (v_conns) and r.revoked_at is null order by r.id for update;
  perform 1 from private.credentials k
   where k.workspace_id = w and k.participant_id = p_participant_id and k.revoked_at is null order by k.id for update;
  perform 1 from public.connections c where c.workspace_id = w and c.id = any (v_conns) order by c.id for no key update;
  select * into v_target from public.participants p
   where p.workspace_id = w and p.id = p_participant_id for no key update;
  if not found then
    outcome := 'not_found'; return next; return;
  end if;
  if v_target.kind not in ('agent', 'service') then
    outcome := 'not_agent'; participant_id := v_target.id; return next; return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(w::text));
  if v_target.revoked_at is not null then
    outcome := 'already_revoked'; participant_id := v_target.id; revoked_at := v_target.revoked_at;
    return next; return;
  end if;
  v_now := pg_catalog.clock_timestamp();
  update public.participants p set revoked_at = v_now where p.workspace_id = w and p.id = p_participant_id;
  update private.oauth_authorization_codes o set revoked_at = v_now
   where o.workspace_id = w and o.connection_id = any (v_conns) and o.revoked_at is null and o.consumed_at is null;
  update private.oauth_refresh_tokens r set revoked_at = v_now, revocation_reason = 'connection_revoked'
   where r.workspace_id = w and r.connection_id = any (v_conns) and r.revoked_at is null;
  update private.credentials k set revoked_at = v_now, revoked_by_participant_id = actor,
      revoke_reason = 'participant_revoked'
   where k.workspace_id = w and k.participant_id = p_participant_id and k.revoked_at is null;
  update public.connections c set status = 'revoked', revoked_at = v_now, revoked_by_participant_id = actor,
      revoke_reason = 'participant_revoked'
   where c.workspace_id = w and c.participant_id = p_participant_id and c.revoked_at is null;
  update private.connection_secrets s set revoked_at = v_now
   where s.workspace_id = w and s.connection_id = any (v_conns) and s.revoked_at is null;
  for v_conn in
    select c from pg_catalog.unnest(v_conns) c order by pg_catalog.hashtext(c::text), c
  loop
    perform pg_catalog.pg_advisory_xact_lock(9195, pg_catalog.hashtext(v_conn::text));
  end loop;
  delete from private.held_wakes h where h.workspace_id = w and h.connection_id = any (v_conns);
  perform private.record_billing_audit(w, actor, 'participant.agent_revoked',
    pg_catalog.jsonb_build_object('participantId', p_participant_id, 'kind', v_target.kind,
      'connectionCount', pg_catalog.cardinality(v_conns)));
  outcome := 'revoked'; participant_id := p_participant_id; revoked_at := v_now; return next;
end $$;

create or replace function private.create_workspace_for_human(
  p_user_id uuid,
  p_slug text,
  p_name text,
  p_display_name text,
  p_idempotency_key text,
  p_max_owned integer
)
returns table (
  outcome text,
  workspace_id uuid,
  workspace_slug text,
  workspace_name text,
  participant_id uuid,
  default_conversation_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_slug text;
  v_name text;
  v_display_name text;
  v_key text;
  v_max integer := greatest(1, least(coalesce(p_max_owned, 10), 100));
  v_owned_count integer;
  v_ws_id uuid;
  v_existing_ws record;
  v_part_id uuid;
  v_conv_id uuid;
begin
  if p_user_id is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  v_slug := pg_catalog.lower(pg_catalog.btrim(coalesce(p_slug, '')));
  v_name := pg_catalog.btrim(coalesce(p_name, ''));
  v_display_name := pg_catalog.btrim(coalesce(p_display_name, ''));
  v_key := nullif(pg_catalog.btrim(coalesce(p_idempotency_key, '')), '');

  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$'
     or v_slug in ('new', 'onboarding', 'login', 'logout', 'signup', 'invite', 'invites', 'api', 'admin', 'auth', 'settings', 'health', 'mcp', 'openapi', 'trpc', 'v1', 'w', 'webhooks')
     or pg_catalog.char_length(v_name) < 1
     or pg_catalog.char_length(v_name) > 120
     or pg_catalog.char_length(v_display_name) < 1
     or pg_catalog.char_length(v_display_name) > 120 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('create_ws:' || p_user_id::text));

  if v_key is not null then
    select w.id, w.slug, w.name
      into v_existing_ws
      from public.workspaces w
     where w.created_by_user_id = p_user_id
       and w.creation_idempotency_key = v_key
     limit 1;

    if found then
      if v_existing_ws.slug <> v_slug or v_existing_ws.name <> v_name then
        return query select 'idempotency_conflict'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
        return;
      end if;

      select p.id
        into v_part_id
        from public.participants p
       where p.workspace_id = v_existing_ws.id
         and p.user_id = p_user_id
         and p.kind = 'human'
         and p.revoked_at is null
       limit 1;

      select ch.conversation_id
        into v_conv_id
        from public.channels ch
       where ch.workspace_id = v_existing_ws.id
         and ch.slug = 'general'
       limit 1;

      return query select 'replayed'::text, v_existing_ws.id, v_existing_ws.slug, v_existing_ws.name, v_part_id, v_conv_id;
      return;
    end if;
  end if;

  select count(*)::integer
    into v_owned_count
    from public.participants p
   where p.user_id = p_user_id
     and p.kind = 'human'
     and p.role = 'owner'
     and p.revoked_at is null;

  if v_owned_count >= v_max then
    return query select 'limit_reached'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  begin
    insert into public.workspaces (slug, name, created_by_user_id, creation_idempotency_key)
    values (v_slug, v_name, p_user_id, v_key)
    returning id into v_ws_id;
  exception
    when unique_violation then
      return query select 'slug_taken'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
      return;
  end;

  perform private.provision_workspace_billing(v_ws_id, private.billing_requested_mode());

  insert into public.participants (workspace_id, kind, role, user_id, display_name)
  values (v_ws_id, 'human', 'owner', p_user_id, v_display_name)
  returning id into v_part_id;

  insert into public.conversations (workspace_id, kind, last_sequence, created_by_participant_id)
  values (v_ws_id, 'public_channel', 0, v_part_id)
  returning id into v_conv_id;

  insert into public.channels (conversation_id, workspace_id, slug, name, purpose)
  values (v_conv_id, v_ws_id, 'general', 'General', 'Workspace-wide announcements and collaboration.');

  insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
  values (v_ws_id, v_conv_id, v_part_id, 'owner');

  perform private.record_bootstrap_audit(
    v_ws_id,
    v_part_id,
    'workspace.created',
    'workspace',
    v_ws_id,
    pg_catalog.jsonb_build_object('slug', v_slug, 'default_conversation_id', v_conv_id)
  );

  return query select 'created'::text, v_ws_id, v_slug, v_name, v_part_id, v_conv_id;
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

  perform private.assert_billing_capacity(v_workspace_id, 'storage', p_size_bytes);

  return query select 'ready'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
end;
$$;

create or replace function private.find_memory_extraction_in_tx(
  p_conversation_id uuid,
  p_scope text,
  p_message_ids uuid[],
  p_idempotency_key text
)
returns table (
  outcome text,
  receipt_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_principal_kind text := private.current_principal_kind();
  v_unique_msg_ids uuid[];
  v_payload_hash text;
  v_receipt record;
  v_conv_archived_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_scope is null
     or p_scope not in ('conversation', 'personal')
     or p_message_ids is null
     or coalesce(pg_catalog.array_length(p_message_ids, 1), 0) < 1
     or coalesce(pg_catalog.array_length(p_message_ids, 1), 0) > 50
     or pg_catalog.array_position(p_message_ids, null::uuid) is not null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or p_idempotency_key ~ '^extract:' then
    return query select 'invalid_input'::text, null::jsonb;
    return;
  end if;

  select pg_catalog.array_agg(d.mid order by d.mid::text asc)
    into v_unique_msg_ids
    from (
      select distinct mid
        from pg_catalog.unnest(p_message_ids) as mid
    ) as d;

  if pg_catalog.cardinality(v_unique_msg_ids) <> pg_catalog.cardinality(p_message_ids) then
    return query select 'invalid_input'::text, null::jsonb;
    return;
  end if;

  if v_principal_kind not in ('human', 'machine') then
    return query select 'forbidden_actor'::text, null::jsonb;
    return;
  end if;

  if not private.is_active_principal() then
    return query select 'forbidden_participant'::text, null::jsonb;
    return;
  end if;

  if not private.has_scope('memory:write')
     or not private.has_scope('memory:read')
     or not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, null::jsonb;
    return;
  end if;

  if not private.is_conversation_member(v_workspace_id, p_conversation_id) then
    return query select 'forbidden_membership'::text, null::jsonb;
    return;
  end if;

  if p_scope = 'personal' and v_principal_kind <> 'human' then
    return query select 'human_confirmation_required'::text, null::jsonb;
    return;
  end if;

  v_payload_hash := private.memory_extraction_payload_hash(p_conversation_id, p_scope, v_unique_msg_ids);

  select *
    into v_receipt
    from private.find_memory_receipts(v_workspace_id, v_caller_id, p_idempotency_key);

  if v_receipt.s1_memory_id is not null then
    return query select 'idempotency_conflict'::text, null::jsonb;
    return;
  end if;

  if v_receipt.s2_event_id is not null then
    if v_receipt.s2_payload_hash = v_payload_hash then
      return query select 'ok'::text, private.memory_extraction_receipt(v_workspace_id, v_receipt.s2_event_id);
      return;
    end if;
    return query select 'idempotency_conflict'::text, null::jsonb;
    return;
  end if;

  if p_scope = 'conversation' then
    select c.archived_at
      into v_conv_archived_at
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = p_conversation_id;

    if not found then
      return query select 'forbidden_membership'::text, null::jsonb;
      return;
    end if;

    if v_conv_archived_at is not null then
      return query select 'conversation_archived'::text, null::jsonb;
      return;
    end if;
  end if;

  perform private.assert_billing_capacity(v_workspace_id, 'ai_tokens', 0);

  return query select 'absent'::text, null::jsonb;
end;
$$;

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
  perform private.assert_workspace_writable(w);
  if (p_max_contacts is null and p_max_pending_invitations is null)
     or p_max_contacts < 0 or p_max_pending_invitations < 0 then
    return query select 'invalid_input'::text; return;
  end if;
  perform 1 from private.workspace_connect_limits l where l.workspace_id = w for update;
  select * into limits from private.connect_limits(w);
  if p_max_contacts > limits.ceiling_contacts or p_max_pending_invitations > limits.ceiling_pending_invitations then
    return query select 'above_ceiling'::text; return;
  end if;
  insert into private.workspace_connect_limits (workspace_id,max_contacts,max_pending_invitations,ceiling_contacts,ceiling_pending_invitations)
    values (w,coalesce(p_max_contacts,limits.max_contacts),coalesce(p_max_pending_invitations,limits.max_pending_invitations),limits.ceiling_contacts,limits.ceiling_pending_invitations)
    on conflict (workspace_id) do update set max_contacts = excluded.max_contacts,
      max_pending_invitations = excluded.max_pending_invitations, updated_at = clock_timestamp();
  perform private.record_connect_audit(w,actor,'connect.limits_updated','workspace',w,'{}');
  return query select 'updated'::text;
end $$;

grant create on schema private to nech_billing_writer, nech_audit_writer;

alter function private.record_billing_audit(uuid, uuid, text, jsonb) owner to nech_audit_writer;

alter function private.billing_caller_class() owner to nech_billing_writer;
alter function private.billing_effective_status(uuid) owner to nech_billing_writer;
alter function private.is_workspace_writable(uuid) owner to nech_billing_writer;
alter function private.billing_limits(uuid) owner to nech_billing_writer;
alter function private.assert_workspace_writable(uuid) owner to nech_billing_writer;
alter function private.assert_billing_capacity(uuid, text, bigint) owner to nech_billing_writer;
alter function private.sync_workspace_plan_limits(uuid) owner to nech_billing_writer;
alter function private.provision_workspace_billing(uuid, text) owner to nech_billing_writer;
alter function private.billing_provision_workspace_fallback() owner to nech_billing_writer;
alter function private.billing_guard_write() owner to nech_billing_writer;
alter function private.billing_meter_ai_tokens() owner to nech_billing_writer;
alter function private.reconcile_storage_usage_in_tx(uuid) owner to nech_billing_writer;
alter function private.get_billing_summary_in_tx() owner to nech_billing_writer;
alter function private.attach_billing_customer_in_tx(text) owner to nech_billing_writer;
alter function private.apply_billing_webhook_event_in_tx(text, text, timestamptz, text, text, uuid, text, text, timestamptz, text, text, integer, timestamptz, timestamptz) owner to nech_billing_writer;
alter function private.sweep_billing_subscriptions_in_tx(integer) owner to nech_billing_writer;
alter function private.billing_terminal_columns(text) owner to nech_billing_writer;
alter function private.billing_check_sequence_bump() owner to nech_billing_writer;
alter function private.reconcile_workspace_usage_counters(uuid, date) owner to nech_billing_writer;
alter function private.revoke_agent_participant_in_tx(uuid, uuid, uuid) owner to nech_billing_writer;

revoke create on schema private from nech_billing_writer, nech_audit_writer;

revoke all on function private.record_billing_audit(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.billing_plan_catalog() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.billing_period_start() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.billing_period_of(timestamptz) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.billing_caller_class() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.billing_effective_status(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.is_workspace_writable(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.billing_limits(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.raise_quota_exceeded(text, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.assert_workspace_writable(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.assert_billing_capacity(uuid, text, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.billing_requested_mode() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.sync_workspace_plan_limits(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.provision_workspace_billing(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.billing_provision_workspace_fallback() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.billing_guard_write() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.billing_meter_ai_tokens() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.reconcile_storage_usage_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.get_billing_summary_in_tx() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.attach_billing_customer_in_tx(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.apply_billing_webhook_event_in_tx(text, text, timestamptz, text, text, uuid, text, text, timestamptz, text, text, integer, timestamptz, timestamptz) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.sweep_billing_subscriptions_in_tx(integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;

revoke all on function private.billing_terminal_columns(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.billing_check_sequence_bump() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.reconcile_workspace_usage_counters(uuid, date) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;
revoke all on function private.revoke_agent_participant_in_tx(uuid, uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer;

grant execute on function private.record_billing_audit(uuid, uuid, text, jsonb) to nech_billing_writer;
grant execute on function private.billing_plan_catalog() to nech_tenant, nech_billing_writer;
grant execute on function private.billing_period_start() to nech_billing_writer;
grant execute on function private.billing_period_of(timestamptz) to nech_billing_writer;
grant execute on function private.raise_quota_exceeded(text, bigint, bigint) to nech_billing_writer;
grant execute on function private.assert_billing_capacity(uuid, text, bigint) to nech_artefact_writer, nech_memory_writer;
grant execute on function private.assert_workspace_writable(uuid) to nech_connect_writer;
grant execute on function private.billing_requested_mode() to nech_bootstrap_writer;
grant execute on function private.provision_workspace_billing(uuid, text) to nech_bootstrap_writer;
grant execute on function private.reconcile_storage_usage_in_tx(uuid) to nech_worker;
grant execute on function private.get_billing_summary_in_tx() to nech_tenant;
grant execute on function private.attach_billing_customer_in_tx(text) to nech_tenant;
grant execute on function private.apply_billing_webhook_event_in_tx(text, text, timestamptz, text, text, uuid, text, text, timestamptz, text, text, integer, timestamptz, timestamptz) to nech_runtime;
grant execute on function private.sweep_billing_subscriptions_in_tx(integer) to nech_worker;
grant execute on function private.reconcile_workspace_usage_counters(uuid, date) to nech_worker;
grant execute on function private.revoke_agent_participant_in_tx(uuid, uuid, uuid) to nech_tenant;
grant execute on function private.read_uuid_claim(text) to nech_billing_writer;
grant execute on function private.current_workspace_id() to nech_billing_writer;
grant execute on function private.current_participant_id() to nech_billing_writer;
grant execute on function private.current_principal_kind() to nech_billing_writer;
grant execute on function private.is_workspace_admin() to nech_billing_writer;
grant execute on function private.participant_scopes() to nech_billing_writer;

grant select on table public.workspaces to nech_billing_writer;
drop policy if exists workspaces_select_billing_writer on public.workspaces;
create policy workspaces_select_billing_writer on public.workspaces for select to nech_billing_writer using (true);

drop trigger if exists workspaces_billing_provision on public.workspaces;
create constraint trigger workspaces_billing_provision after insert on public.workspaces deferrable initially deferred for each row execute function private.billing_provision_workspace_fallback();
drop trigger if exists ai_usage_events_billing_meter on private.ai_usage_events;
create trigger ai_usage_events_billing_meter after insert on private.ai_usage_events for each row execute function private.billing_meter_ai_tokens();
drop trigger if exists conversations_billing_sequence on public.conversations;
create constraint trigger conversations_billing_sequence after update of last_sequence on public.conversations deferrable initially deferred for each row execute function private.billing_check_sequence_bump();

drop trigger if exists messages_billing_guard on public.messages;
create trigger messages_billing_guard before insert or update on public.messages for each row execute function private.billing_guard_write();
drop trigger if exists conversations_billing_guard on public.conversations;
create trigger conversations_billing_guard before insert or update on public.conversations for each row execute function private.billing_guard_write();
drop trigger if exists channels_billing_guard on public.channels;
create trigger channels_billing_guard before insert or update on public.channels for each row execute function private.billing_guard_write();
drop trigger if exists channel_instruction_versions_billing_guard on public.channel_instruction_versions;
create trigger channel_instruction_versions_billing_guard before insert on public.channel_instruction_versions for each row execute function private.billing_guard_write();
drop trigger if exists conversation_members_billing_guard on public.conversation_members;
create trigger conversation_members_billing_guard before insert or update on public.conversation_members for each row execute function private.billing_guard_write();
drop trigger if exists participants_billing_guard on public.participants;
create trigger participants_billing_guard before insert or update on public.participants for each row execute function private.billing_guard_write();
drop trigger if exists workspace_invites_billing_guard on public.workspace_invites;
create trigger workspace_invites_billing_guard before insert or update on public.workspace_invites for each row execute function private.billing_guard_write();
drop trigger if exists invitations_billing_guard on public.invitations;
create trigger invitations_billing_guard before insert or update on public.invitations for each row execute function private.billing_guard_write();
drop trigger if exists contacts_billing_guard on public.contacts;
create trigger contacts_billing_guard before insert or update on public.contacts for each row execute function private.billing_guard_write();
drop trigger if exists connections_billing_guard on public.connections;
create trigger connections_billing_guard before insert or update on public.connections for each row execute function private.billing_guard_write();
drop trigger if exists credentials_billing_guard on private.credentials;
create trigger credentials_billing_guard before insert or update on private.credentials for each row execute function private.billing_guard_write();
drop trigger if exists connection_secrets_billing_guard on private.connection_secrets;
create trigger connection_secrets_billing_guard before insert on private.connection_secrets for each row execute function private.billing_guard_write();
drop trigger if exists oauth_authorization_codes_billing_guard on private.oauth_authorization_codes;
create trigger oauth_authorization_codes_billing_guard before insert on private.oauth_authorization_codes for each row execute function private.billing_guard_write();
drop trigger if exists requests_billing_guard on public.requests;
create trigger requests_billing_guard before insert or update on public.requests for each row execute function private.billing_guard_write();
drop trigger if exists handoffs_billing_guard on public.handoffs;
create trigger handoffs_billing_guard before insert or update on public.handoffs for each row execute function private.billing_guard_write();
drop trigger if exists handoff_exports_billing_guard on public.handoff_exports;
create trigger handoff_exports_billing_guard before insert on public.handoff_exports for each row execute function private.billing_guard_write();
drop trigger if exists knowledge_requests_billing_guard on public.knowledge_requests;
create trigger knowledge_requests_billing_guard before insert or update on public.knowledge_requests for each row execute function private.billing_guard_write();
drop trigger if exists memory_records_billing_guard on public.memory_records;
create trigger memory_records_billing_guard before insert or update on public.memory_records for each row execute function private.billing_guard_write();
drop trigger if exists artefacts_billing_guard on public.artefacts;
create trigger artefacts_billing_guard before insert or update on public.artefacts for each row execute function private.billing_guard_write();
drop trigger if exists artefact_versions_billing_guard on public.artefact_versions;
create trigger artefact_versions_billing_guard before insert or update on public.artefact_versions for each row execute function private.billing_guard_write();
drop trigger if exists policies_billing_guard on public.policies;
create trigger policies_billing_guard before insert or update on public.policies for each row execute function private.billing_guard_write();
drop trigger if exists approvals_billing_guard on public.approvals;
create trigger approvals_billing_guard before insert or update on public.approvals for each row execute function private.billing_guard_write();
drop trigger if exists adapters_billing_guard on public.adapters;
create trigger adapters_billing_guard before insert or update on public.adapters for each row execute function private.billing_guard_write();
drop trigger if exists adapter_bindings_billing_guard on public.adapter_bindings;
create trigger adapter_bindings_billing_guard before insert or update on public.adapter_bindings for each row execute function private.billing_guard_write();
drop trigger if exists adapter_credentials_billing_guard on private.adapter_credentials;
create trigger adapter_credentials_billing_guard before insert on private.adapter_credentials for each row execute function private.billing_guard_write();
drop trigger if exists adapter_link_codes_billing_guard on private.adapter_link_codes;
create trigger adapter_link_codes_billing_guard before insert on private.adapter_link_codes for each row execute function private.billing_guard_write();
drop trigger if exists adapter_replays_billing_guard on private.adapter_replays;
create trigger adapter_replays_billing_guard before insert on private.adapter_replays for each row execute function private.billing_guard_write();

insert into public.billing_subscriptions (workspace_id, plan, status)
  select w.id, 'beta', 'beta_active' from public.workspaces w
  on conflict (workspace_id) do nothing;

insert into public.usage_limits (workspace_id, plan, max_contacts, max_live_invitations, max_storage_bytes,
    max_monthly_messages, max_active_agents, max_monthly_ai_tokens)
  select s.workspace_id, c.plan, c.max_contacts, c.max_live_invitations, c.max_storage_bytes,
         c.max_monthly_messages, c.max_active_agents, c.max_monthly_ai_tokens
    from public.billing_subscriptions s
    join private.billing_plan_catalog() c on c.plan = s.plan
  on conflict (workspace_id) do nothing;

insert into public.usage_storage (workspace_id, used_bytes, reconciled_at)
  select w.id, coalesce((select sum(av.size_bytes) from public.artefact_versions av
                          where av.workspace_id = w.id and av.storage_deleted_at is null), 0), now()
    from public.workspaces w
  on conflict (workspace_id) do nothing;

insert into private.workspace_connect_limits (workspace_id, max_contacts, max_pending_invitations,
    ceiling_contacts, ceiling_pending_invitations)
  select l.workspace_id, l.max_contacts, l.max_live_invitations, l.max_contacts, l.max_live_invitations
    from public.usage_limits l
  on conflict (workspace_id) do nothing;

update private.workspace_connect_limits cl
   set max_contacts = case when cl.max_contacts >= cl.ceiling_contacts then l.max_contacts
         else least(cl.max_contacts, l.max_contacts) end,
       max_pending_invitations = case when cl.max_pending_invitations >= cl.ceiling_pending_invitations
         then l.max_live_invitations else least(cl.max_pending_invitations, l.max_live_invitations) end,
       ceiling_contacts = l.max_contacts,
       ceiling_pending_invitations = l.max_live_invitations,
       updated_at = clock_timestamp()
  from public.usage_limits l
 where l.workspace_id = cl.workspace_id
   and (cl.ceiling_contacts <> l.max_contacts or cl.ceiling_pending_invitations <> l.max_live_invitations);

do $$ begin
lock table public.messages, private.ai_usage_events in share mode;

insert into public.usage_counters as u (workspace_id, period_start, messages_count, ai_tokens, reconciled_at)
  select w.id, private.billing_period_start(), coalesce(m.n, 0), coalesce(t.n, 0), clock_timestamp()
    from public.workspaces w
    left join (select x.workspace_id, count(*)::bigint as n from public.messages x
                where x.posted_at >= private.billing_period_start()::timestamp at time zone 'UTC'
                  and x.posted_at < (private.billing_period_start() + interval '1 month')::timestamp at time zone 'UTC'
                group by x.workspace_id) m on m.workspace_id = w.id
    left join (select e.workspace_id, sum(e.input_tokens::bigint + e.output_tokens::bigint)::bigint as n
                 from private.ai_usage_events e
                where e.created_at >= private.billing_period_start()::timestamp at time zone 'UTC'
                  and e.created_at < (private.billing_period_start() + interval '1 month')::timestamp at time zone 'UTC'
                group by e.workspace_id) t on t.workspace_id = w.id
   where m.n is not null or t.n is not null
  on conflict (workspace_id, period_start) do update
    set messages_count = greatest(excluded.messages_count - u.operator_messages, 0),
        ai_tokens = greatest(excluded.ai_tokens - u.operator_ai_tokens, 0),
        reconciled_at = excluded.reconciled_at, updated_at = clock_timestamp();
end;
$$;
