set lock_timeout = '5s';

alter table private.adapter_credentials add column if not exists provider_account text;
alter table private.adapter_credentials drop constraint if exists adapter_credentials_provider_account_check;
alter table private.adapter_credentials add constraint adapter_credentials_provider_account_check check (
  provider_account is null
  or (purpose in ('telegram_bot_token', 'telegram_secret_token') and provider_account ~ '^[0-9]+$'));
alter table private.adapter_link_codes add column if not exists provider_account text;
alter table public.adapters drop constraint if exists adapters_telegram_bot_username_check;
alter table public.adapters add constraint adapters_telegram_bot_username_check check (
  telegram_bot_username is null or telegram_bot_username ~ '^[A-Za-z][A-Za-z0-9_]{3,31}$');

create or replace function private.lock_latest_adapter_secret(p_workspace_id uuid, p_adapter_id uuid, p_purpose text)
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_latest integer;
  v_locked integer := 0;
begin
  loop
    select coalesce(max(c.version), 0)
      into v_latest
      from private.adapter_credentials c
     where c.workspace_id = p_workspace_id
       and c.adapter_id = p_adapter_id
       and c.purpose = p_purpose;
    if v_latest = v_locked then
      return v_latest;
    end if;
    perform 1
      from private.adapter_credentials c
     where c.workspace_id = p_workspace_id
       and c.adapter_id = p_adapter_id
       and c.purpose = p_purpose
       and c.version = v_latest
       for update;
    v_locked := v_latest;
  end loop;
end;
$$;

create or replace function private.adapter_has_live_link(p_workspace_id uuid, p_adapter_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
      from public.adapter_bindings b
     where b.workspace_id = p_workspace_id
       and b.adapter_id = p_adapter_id
       and b.status = 'active'
  )
$$;

create or replace function private.save_adapter_secret(
  p_workspace_id uuid,
  p_adapter_id uuid,
  p_purpose text,
  p_version integer,
  p_secret_id uuid,
  p_key_id text,
  p_iv bytea,
  p_ciphertext bytea,
  p_auth_tag bytea,
  p_provider_account text
)
returns void
language sql
volatile
security invoker
set search_path = ''
as $$
  update private.adapter_credentials c
     set revoked_at = pg_catalog.clock_timestamp()
   where c.workspace_id = p_workspace_id
     and c.adapter_id = p_adapter_id
     and c.purpose = p_purpose
     and c.version < p_version
     and c.revoked_at is null;
  insert into private.adapter_credentials (
    id, workspace_id, adapter_id, purpose, version, key_id, iv, ciphertext, auth_tag, created_by_participant_id,
    provider_account
  ) values (
    p_secret_id, p_workspace_id, p_adapter_id, p_purpose, p_version, p_key_id, p_iv, p_ciphertext, p_auth_tag,
    private.current_participant_id(), p_provider_account
  );
$$;

create or replace function private.set_adapter_credential_in_tx(p_adapter_id uuid, p_purpose text, p_secret_id uuid,
  p_key_id text, p_iv bytea, p_ciphertext bytea, p_auth_tag bytea)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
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
       or (v_kind = 'telegram' and p_purpose = 'reply_token_key')) then
    return 'invalid_input';
  end if;
  v_version := private.lock_latest_adapter_secret(w, p_adapter_id, p_purpose);
  perform 1 from public.adapters a where a.workspace_id = w and a.id = p_adapter_id for no key update;
  if not found then return 'not_found'; end if;
  if p_purpose = 'resend_api_key' and v_version > 0 and private.adapter_has_live_link(w, p_adapter_id) then
    return 'conflict';
  end if;
  perform private.save_adapter_secret(w, p_adapter_id, p_purpose, v_version + 1, p_secret_id, p_key_id, p_iv,
    p_ciphertext, p_auth_tag, null);
  return 'ok';
exception
  when unique_violation then return 'conflict';
  when foreign_key_violation then return 'not_found';
  when check_violation then return 'invalid_input';
end $$;

create or replace function private.read_telegram_bot_in_tx(p_adapter_id uuid)
returns table (outcome text, secret_id uuid, provider_account text, key_id text, iv bytea, ciphertext bytea, auth_tag bytea)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  w uuid := private.current_workspace_id();
  v_kind text;
begin
  if w is null or private.is_workspace_admin() is not true then
    outcome := 'forbidden';
    return next;
    return;
  end if;
  select a.kind into v_kind from public.adapters a where a.workspace_id = w and a.id = p_adapter_id;
  outcome := case
    when v_kind is null then 'not_found'
    when v_kind <> 'telegram' then 'invalid_input'
    else 'ok'
  end;
  if outcome = 'ok' then
    select c.id, c.provider_account, c.key_id, c.iv, c.ciphertext, c.auth_tag
      into secret_id, provider_account, key_id, iv, ciphertext, auth_tag
      from private.adapter_credentials c
     where c.workspace_id = w
       and c.adapter_id = p_adapter_id
       and c.purpose = 'telegram_bot_token'
     order by c.version desc
     limit 1;
  end if;
  return next;
end;
$$;

create or replace function private.set_telegram_bot_in_tx(
  p_adapter_id uuid,
  p_account text,
  p_username text,
  p_compared_secret_id uuid,
  p_compared_account text,
  p_token_id uuid,
  p_token_key_id text,
  p_token_iv bytea,
  p_token_ciphertext bytea,
  p_token_auth_tag bytea,
  p_webhook_id uuid,
  p_webhook_key_id text,
  p_webhook_iv bytea,
  p_webhook_ciphertext bytea,
  p_webhook_auth_tag bytea
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  w uuid := private.current_workspace_id();
  v_kind text;
  v_token_version integer;
  v_webhook_version integer;
  v_earlier_id uuid;
  v_earlier_account text;
begin
  if w is null or private.is_workspace_admin() is not true then
    return 'forbidden';
  end if;
  if p_account is null or p_username is null
     or p_token_id is null or p_token_key_id is null or p_token_iv is null or p_token_ciphertext is null
     or p_token_auth_tag is null or p_webhook_id is null or p_webhook_key_id is null or p_webhook_iv is null
     or p_webhook_ciphertext is null or p_webhook_auth_tag is null then
    return 'invalid_input';
  end if;
  select a.kind into v_kind from public.adapters a where a.workspace_id = w and a.id = p_adapter_id;
  if not found then return 'not_found'; end if;
  if v_kind <> 'telegram' then return 'invalid_input'; end if;

  v_token_version := private.lock_latest_adapter_secret(w, p_adapter_id, 'telegram_bot_token');
  v_webhook_version := private.lock_latest_adapter_secret(w, p_adapter_id, 'telegram_secret_token');
  perform 1 from public.adapters a where a.workspace_id = w and a.id = p_adapter_id for no key update;
  if not found then return 'not_found'; end if;

  select c.id, c.provider_account
    into v_earlier_id, v_earlier_account
    from private.adapter_credentials c
   where c.workspace_id = w
     and c.adapter_id = p_adapter_id
     and c.purpose = 'telegram_bot_token'
     and c.version = v_token_version;
  if found and v_earlier_account is null then
    if v_earlier_id is distinct from p_compared_secret_id then
      return 'conflict';
    end if;
    v_earlier_account := p_compared_account;
  end if;
  if v_token_version > 0 and v_earlier_account is distinct from p_account
     and (private.adapter_has_live_link(w, p_adapter_id) or exists (
       select 1
         from public.adapter_deliveries d
        where d.workspace_id = w
          and d.adapter_id = p_adapter_id
          and (d.provider_message_id is not null or d.status = 'leased'))) then
    return 'conflict';
  end if;

  perform private.save_adapter_secret(w, p_adapter_id, 'telegram_bot_token', v_token_version + 1, p_token_id,
    p_token_key_id, p_token_iv, p_token_ciphertext, p_token_auth_tag, p_account);
  perform private.save_adapter_secret(w, p_adapter_id, 'telegram_secret_token', v_webhook_version + 1, p_webhook_id,
    p_webhook_key_id, p_webhook_iv, p_webhook_ciphertext, p_webhook_auth_tag, p_account);
  update public.adapters a
     set telegram_bot_username = p_username,
         updated_by_participant_id = private.current_participant_id(),
         updated_at = pg_catalog.clock_timestamp()
   where a.workspace_id = w
     and a.id = p_adapter_id
     and a.telegram_bot_username is distinct from p_username;
  return 'ok';
exception
  when unique_violation then return 'conflict';
  when foreign_key_violation then return 'not_found';
  when check_violation then return 'invalid_input';
end;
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
  if v_status = 'disabled' and not private.is_workspace_writable(w) then
    v_display := null; v_from := null; v_domain := null; v_bot := null;
  end if;
  if v_domain <> prior.email_reply_domain and private.adapter_has_live_link(w, prior.id) then
    if v_status is distinct from 'disabled' then
      outcome := 'conflict'; adapter_id := prior.id; version := prior.version; return next; return;
    end if;
    update public.adapter_bindings b set status = 'revoked', revoked_at = v_now, revoked_by_participant_id = actor,
      updated_at = v_now where b.workspace_id = w and b.adapter_id = prior.id and b.status = 'active';
  end if;
  if exists (select 1 from private.adapter_credentials c where c.workspace_id = w and c.adapter_id = prior.id
       and c.purpose = 'telegram_bot_token' and c.revoked_at is null and c.provider_account is not null) then
    v_bot := null;
  end if;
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
  when unique_violation then
    select a.id into adapter_id from public.adapters a where a.workspace_id = w and a.kind = p_kind and a.status = 'active';
    outcome := 'conflict'; version := null; return next;
  when foreign_key_violation then outcome := 'not_found'; adapter_id := null; version := null; return next;
  when check_violation or not_null_violation or invalid_text_representation then
    outcome := 'invalid_input'; adapter_id := null; version := null; return next;
end $$;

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
  perform 1 from private.adapter_credentials c where c.workspace_id = w and c.adapter_id = p_adapter_id
    and c.purpose = 'resend_api_key' and c.revoked_at is null;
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
  v_account text;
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
  select c.provider_account into v_account from private.adapter_credentials c where c.workspace_id = w
    and c.adapter_id = p_adapter_id and c.purpose = 'telegram_secret_token' and c.revoked_at is null;
  if not found then outcome := 'not_found'; return next; return; end if;
  insert into private.adapter_link_codes as c (workspace_id, adapter_id, participant_id, code_sha256, expires_at, created_at,
    provider_account)
  values (w, p_adapter_id, actor, p_code_sha256, v_now + make_interval(secs => p_ttl_seconds), v_now, v_account)
  returning c.id, c.expires_at into link_code_id, expires_at;
  outcome := 'ok'; return next;
exception
  when unique_violation then outcome := 'conflict'; link_code_id := null; expires_at := null; return next;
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
          and p.kind = 'human' and p.revoked_at is null and p.user_id is not null)
       or not exists (
        select 1 from private.adapter_credentials c where c.workspace_id = w and c.adapter_id = p_adapter_id
          and c.purpose = 'telegram_secret_token' and c.revoked_at is null
          and c.provider_account = code.provider_account) then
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

create or replace function private.record_adapter_audit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nullif(pg_catalog.current_setting('nech.participant_id', true), '')::uuid;
  v_entity text;
  v_events jsonb := '{}';
  v_metadata jsonb;
  v_fields text[];
begin
  if tg_table_name = 'adapters' then
    v_entity := 'adapter';
    v_metadata := pg_catalog.jsonb_build_object('kind', new.kind);
    if tg_op = 'INSERT' then
      v_events := pg_catalog.jsonb_build_object('adapter.created', v_metadata);
    else
      if new.status <> old.status then
        v_events := pg_catalog.jsonb_build_object(
          case new.status when 'disabled' then 'adapter.disabled' else 'adapter.enabled' end, v_metadata);
      end if;
      v_fields := pg_catalog.array_remove(array[
        case when new.display_name is distinct from old.display_name then 'displayName' end,
        case when new.email_from is distinct from old.email_from then 'emailFrom' end,
        case when new.email_reply_domain is distinct from old.email_reply_domain then 'emailReplyDomain' end,
        case when new.telegram_bot_username is distinct from old.telegram_bot_username then 'telegramBotUsername' end
      ], null);
      if pg_catalog.cardinality(v_fields) > 0 then
        v_events := v_events || pg_catalog.jsonb_build_object(
          'adapter.updated', v_metadata || pg_catalog.jsonb_build_object('fields', v_fields));
      end if;
    end if;
  elsif tg_table_name = 'adapter_credentials' then
    v_entity := 'adapter_credential';
    v_events := pg_catalog.jsonb_build_object('adapter_credential.set', pg_catalog.jsonb_build_object(
      'adapterId', new.adapter_id, 'purpose', new.purpose, 'version', new.version));
  else
    if tg_op = 'UPDATE' and new.status = old.status then
      return null;
    end if;
    v_entity := 'adapter_binding';
    v_actor := coalesce(v_actor, case new.status when 'active' then new.participant_id else new.revoked_by_participant_id end);
    v_events := pg_catalog.jsonb_build_object(
      case new.status when 'active' then 'adapter_binding.created' else 'adapter_binding.revoked' end,
      pg_catalog.jsonb_build_object('adapterId', new.adapter_id, 'kind', new.kind, 'participantId', new.participant_id));
  end if;

  insert into public.audit_events (
    workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata
  )
  select new.workspace_id,
         case when v_actor is null then 'system_worker' else 'participant' end,
         v_actor,
         e.key,
         v_entity,
         new.id,
         e.value
    from pg_catalog.jsonb_each(v_events) e;
  return null;
end;
$$;

grant create on schema private to nech_adapter_writer, nech_audit_writer;
alter function private.lock_latest_adapter_secret(uuid, uuid, text) owner to nech_adapter_writer;
alter function private.adapter_has_live_link(uuid, uuid) owner to nech_adapter_writer;
alter function private.save_adapter_secret(uuid, uuid, text, integer, uuid, text, bytea, bytea, bytea, text) owner to nech_adapter_writer;
alter function private.set_adapter_credential_in_tx(uuid, text, uuid, text, bytea, bytea, bytea) owner to nech_adapter_writer;
alter function private.read_telegram_bot_in_tx(uuid) owner to nech_adapter_writer;
alter function private.set_telegram_bot_in_tx(uuid, text, text, uuid, text, uuid, text, bytea, bytea, bytea, uuid, text, bytea, bytea, bytea) owner to nech_adapter_writer;
alter function private.set_adapter_in_tx(uuid, text, integer, jsonb) owner to nech_adapter_writer;
alter function private.record_adapter_audit() owner to nech_audit_writer;
revoke create on schema private from nech_adapter_writer, nech_audit_writer;

revoke all on function private.lock_latest_adapter_secret(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.adapter_has_live_link(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.save_adapter_secret(uuid, uuid, text, integer, uuid, text, bytea, bytea, bytea, text) from public, anon, authenticated, service_role;
revoke all on function private.read_telegram_bot_in_tx(uuid) from public, anon, authenticated, service_role;
revoke all on function private.set_telegram_bot_in_tx(uuid, text, text, uuid, text, uuid, text, bytea, bytea, bytea, uuid, text, bytea, bytea, bytea) from public, anon, authenticated, service_role;
revoke all on function private.record_adapter_audit() from public, anon, authenticated, service_role;
grant execute on function private.is_workspace_writable(uuid) to nech_adapter_writer;
grant execute on function private.read_telegram_bot_in_tx(uuid) to nech_tenant;
grant execute on function private.set_telegram_bot_in_tx(uuid, text, text, uuid, text, uuid, text, bytea, bytea, bytea, uuid, text, bytea, bytea, bytea) to nech_tenant;

create or replace trigger adapters_audit
  after insert or update on public.adapters
  for each row
  execute function private.record_adapter_audit();

create or replace trigger adapter_credentials_audit
  after insert on private.adapter_credentials
  for each row
  execute function private.record_adapter_audit();

create or replace trigger adapter_bindings_audit
  after insert or update of status on public.adapter_bindings
  for each row
  execute function private.record_adapter_audit();

with ended as (
  update private.adapter_credentials c
     set revoked_at = pg_catalog.clock_timestamp()
   where c.purpose = 'telegram_secret_token'
     and c.provider_account is null
     and c.revoked_at is null
  returning c.id, c.workspace_id, c.adapter_id, c.purpose, c.version
)
insert into public.audit_events (
  workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata
)
select e.workspace_id,
       'system_worker',
       null,
       'adapter_credential.revoked',
       'adapter_credential',
       e.id,
       pg_catalog.jsonb_build_object(
         'adapterId', e.adapter_id,
         'purpose', e.purpose,
         'version', e.version,
         'reason', 'nech_makes_this_token'
       )
  from ended e;

alter table private.adapter_credentials drop constraint if exists adapter_credentials_made_webhook_token_check;
alter table private.adapter_credentials add constraint adapter_credentials_made_webhook_token_check check (
  purpose <> 'telegram_secret_token' or provider_account is not null or revoked_at is not null);

reset lock_timeout;
