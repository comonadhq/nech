do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_oauth_writer') then
    create role nech_oauth_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_oauth_writer from nech_runtime;
revoke nech_oauth_writer from nech_worker_runtime;
grant nech_oauth_writer to postgres with inherit true, set true;

grant usage on schema public to nech_oauth_writer;
grant usage on schema private to nech_oauth_writer;

alter table private.credentials
  drop constraint if exists credentials_token_prefix_check;

alter table private.credentials
  add column if not exists oauth_resource text null;

alter table private.credentials
  add constraint credentials_token_prefix_check
  check (token_prefix is null or token_prefix in ('nech_pat_', 'nech_mcp_'));

alter table private.credentials
  add constraint credentials_oauth_resource_check
  check (
    (token_prefix = 'nech_mcp_') = (oauth_resource is not null)
    and (
      oauth_resource is null
      or (
        pg_catalog.char_length(oauth_resource) <= 2048
        and oauth_resource ~ '^https?://'
      )
    )
  );

create table if not exists private.oauth_clients (
  id uuid not null default gen_random_uuid(),
  client_name text not null,
  redirect_uris text[] not null,
  grant_types text[] not null default array['authorization_code', 'refresh_token']::text[],
  response_types text[] not null default array['code']::text[],
  token_endpoint_auth_method text not null default 'none',
  scopes text[] not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  revoked_at timestamptz null,
  constraint oauth_clients_pkey primary key (id),
  constraint oauth_clients_name_check check (
    pg_catalog.char_length(pg_catalog.btrim(client_name)) between 1 and 120
  ),
  constraint oauth_clients_redirect_uris_check check (
    pg_catalog.cardinality(redirect_uris) between 1 and 10
  ),
  constraint oauth_clients_grant_types_check check (
    pg_catalog.cardinality(grant_types) >= 1
    and grant_types <@ array['authorization_code', 'refresh_token']::text[]
    and 'authorization_code' = any(grant_types)
  ),
  constraint oauth_clients_response_types_check check (
    response_types = array['code']::text[]
  ),
  constraint oauth_clients_auth_method_check check (
    token_endpoint_auth_method = 'none'
  ),
  constraint oauth_clients_scopes_check check (
    pg_catalog.cardinality(scopes) between 1 and 4
    and scopes <@ array['messages:send', 'messages:read', 'channels:write', 'conversations:write']::text[]
  )
);

create table if not exists private.oauth_authorization_codes (
  code_hash text not null,
  client_id uuid not null,
  workspace_id uuid not null,
  connection_id uuid not null,
  approved_by_participant_id uuid not null,
  redirect_uri text not null,
  resource text not null,
  code_challenge text not null,
  code_challenge_method text not null default 'S256',
  scopes text[] not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz null,
  revoked_at timestamptz null,
  exchanged_family_id uuid null,
  constraint oauth_authorization_codes_pkey primary key (code_hash),
  constraint oauth_authorization_codes_hash_check check (code_hash ~ '^[0-9a-f]{64}$'),
  constraint oauth_authorization_codes_client_fkey foreign key (client_id)
    references private.oauth_clients (id) on delete restrict,
  constraint oauth_authorization_codes_connection_fkey foreign key (workspace_id, connection_id)
    references public.connections (workspace_id, id) on delete restrict,
  constraint oauth_authorization_codes_approver_fkey foreign key (workspace_id, approved_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  constraint oauth_authorization_codes_redirect_uri_check check (
    pg_catalog.char_length(redirect_uri) between 1 and 2048
    and redirect_uri ~ '^https?://'
  ),
  constraint oauth_authorization_codes_resource_check check (
    pg_catalog.char_length(resource) between 1 and 2048
    and resource ~ '^https?://'
  ),
  constraint oauth_authorization_codes_challenge_check check (
    code_challenge ~ '^[A-Za-z0-9_-]{43}$'
  ),
  constraint oauth_authorization_codes_method_check check (
    code_challenge_method = 'S256'
  ),
  constraint oauth_authorization_codes_scopes_check check (
    pg_catalog.cardinality(scopes) between 1 and 4
    and scopes <@ array['messages:send', 'messages:read', 'channels:write', 'conversations:write']::text[]
  ),
  constraint oauth_authorization_codes_expires_check check (
    expires_at > created_at
    and expires_at <= created_at + interval '120 seconds'
  )
);

create index if not exists oauth_authorization_codes_workspace_connection_idx
  on private.oauth_authorization_codes (workspace_id, connection_id);

create table if not exists private.oauth_refresh_tokens (
  id uuid not null default gen_random_uuid(),
  token_hash text not null,
  family_id uuid not null,
  client_id uuid not null,
  workspace_id uuid not null,
  connection_id uuid not null,
  access_credential_id uuid not null,
  resource text not null,
  scopes text[] not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz null,
  replaced_by_id uuid null,
  revoked_at timestamptz null,
  revocation_reason text null,
  constraint oauth_refresh_tokens_pkey primary key (id),
  constraint oauth_refresh_tokens_token_hash_key unique (token_hash),
  constraint oauth_refresh_tokens_access_cred_key unique (workspace_id, access_credential_id),
  constraint oauth_refresh_tokens_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint oauth_refresh_tokens_client_fkey foreign key (client_id)
    references private.oauth_clients (id) on delete restrict,
  constraint oauth_refresh_tokens_connection_fkey foreign key (workspace_id, connection_id)
    references public.connections (workspace_id, id) on delete restrict,
  constraint oauth_refresh_tokens_credential_fkey foreign key (workspace_id, access_credential_id)
    references private.credentials (workspace_id, id) on delete restrict,
  constraint oauth_refresh_tokens_replaced_by_fkey foreign key (replaced_by_id)
    references private.oauth_refresh_tokens (id) on delete restrict,
  constraint oauth_refresh_tokens_replaced_self_check check (
    replaced_by_id is null or replaced_by_id <> id
  ),
  constraint oauth_refresh_tokens_resource_check check (
    pg_catalog.char_length(resource) between 1 and 2048
    and resource ~ '^https?://'
  ),
  constraint oauth_refresh_tokens_scopes_check check (
    pg_catalog.cardinality(scopes) between 1 and 4
    and scopes <@ array['messages:send', 'messages:read', 'channels:write', 'conversations:write']::text[]
  ),
  constraint oauth_refresh_tokens_expires_check check (
    expires_at > created_at
    and expires_at <= created_at + interval '31 days'
  ),
  constraint oauth_refresh_tokens_revocation_reason_check check (
    revocation_reason is null
    or revocation_reason in (
      'code_reuse_detected',
      'refresh_reuse_detected',
      'client_revoked',
      'credential_revoked',
      'connection_revoked',
      'client_inactive',
      'expired',
      'grant_not_allowed'
    )
  )
);

create index if not exists oauth_refresh_tokens_family_idx
  on private.oauth_refresh_tokens (family_id, id asc);

create index if not exists oauth_refresh_tokens_workspace_connection_idx
  on private.oauth_refresh_tokens (workspace_id, connection_id);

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
  expires_at timestamptz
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
    c.expires_at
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

create or replace function private.lookup_oauth_access_credential(
  p_token_hash text,
  p_expected_resource text
)
returns table (
  credential_id uuid,
  workspace_id uuid,
  participant_id uuid,
  connection_id uuid,
  scopes text[],
  expires_at timestamptz,
  oauth_resource text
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
    c.scopes,
    c.expires_at,
    c.oauth_resource
  from private.credentials c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  join public.connections conn
    on conn.workspace_id = c.workspace_id
   and conn.id = c.connection_id
   and conn.participant_id = c.participant_id
  where p_token_hash is not null
    and p_expected_resource is not null
    and c.token_hash = p_token_hash
    and c.usage = 'bearer'
    and c.token_prefix = 'nech_mcp_'
    and c.principal_kind = 'machine'
    and c.contact_id is null
    and c.oauth_resource = p_expected_resource
    and c.revoked_at is null
    and c.expires_at is not null
    and c.expires_at > pg_catalog.clock_timestamp()
    and p.revoked_at is null
    and conn.transport = 'mcp'
    and conn.status = 'active'
    and conn.revoked_at is null
$$;

create or replace function private.rotate_credential_in_tx(
  p_credential_id uuid,
  p_token_hash text,
  p_token_hint text,
  p_overlap_seconds integer
)
returns table (
  outcome text,
  new_credential_id uuid,
  old_credential_id uuid,
  connection_id uuid,
  participant_id uuid,
  token_prefix text,
  token_hint text,
  scopes text[],
  old_expires_at timestamptz,
  old_revoked_at timestamptz,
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
  v_now timestamptz;
  v_old private.credentials%rowtype;
  v_pred private.credentials%rowtype;
  v_conn public.connections%rowtype;
  v_new private.credentials%rowtype;
  v_caller_ok boolean;
  v_agent_ok boolean;
  v_has_successor boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_pred_id uuid;
  v_pred_revoked boolean := false;
  v_new_expires_at timestamptz;
  v_old_expires_at timestamptz;
  v_old_revoked_at timestamptz;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_token_hint is null
     or p_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_overlap_seconds is null
     or p_overlap_seconds < 0
     or p_overlap_seconds > 604800 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select c.rotated_from_credential_id
    into v_pred_id
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  if v_pred_id is not null then
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = any(array[p_credential_id, v_pred_id])
     order by c.id asc
       for no key update;
  else
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = p_credential_id
       for no key update;
  end if;

  select *
    into v_old
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  if v_old.id is null then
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
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.connection_id is not null then
    select *
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.connection_id
       for share;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(array[v_caller_id, v_old.participant_id])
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
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.principal_kind <> 'machine'
     or v_old.usage <> 'bearer'
     or v_old.token_prefix = 'nech_mcp_'
     or v_old.connection_id is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  select true
    into v_agent_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_old.participant_id
     and p.revoked_at is null;

  if v_conn.id is null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or coalesce(v_agent_ok, false) is false then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select exists (
    select 1
      from private.credentials s
     where s.workspace_id = v_workspace_id
       and s.rotated_from_credential_id = v_old.id
  )
    into v_has_successor;

  if v_has_successor then
    return query select 'already_rotated'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.revoked_at is not null
     or (v_old.expires_at is not null and v_old.expires_at <= v_now) then
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.scopes is null or pg_catalog.cardinality(v_old.scopes) < 1 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array v_old.scopes loop
    if v_scope is null
       or v_scope not in ('messages:send', 'messages:read', 'channels:write', 'conversations:write')
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  if v_old.rotated_from_credential_id is not null then
    select *
      into v_pred
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.rotated_from_credential_id;

    if v_pred.id is not null and v_pred.revoked_at is null then
      update private.credentials c
         set revoked_at = v_now,
             revoked_by_participant_id = v_caller_id,
             revoke_reason = 'superseded_by_rotation'
       where c.workspace_id = v_workspace_id
         and c.id = v_pred.id;
      v_pred_revoked := true;
    end if;
  end if;

  v_new_expires_at := case
    when v_old.expires_at is null then null
    when v_old.expires_at > v_old.created_at then
      greatest(v_old.expires_at, v_now + (v_old.expires_at - v_old.created_at))
    else v_old.expires_at
  end;

  insert into private.credentials (
    workspace_id,
    participant_id,
    connection_id,
    contact_id,
    principal_kind,
    usage,
    token_prefix,
    token_hash,
    token_hint,
    scopes,
    expires_at,
    created_by_participant_id,
    rotated_from_credential_id,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_old.participant_id,
    v_old.connection_id,
    null,
    'machine',
    'bearer',
    'nech_pat_',
    p_token_hash,
    p_token_hint,
    v_clean_scopes,
    v_new_expires_at,
    v_caller_id,
    v_old.id,
    v_now,
    v_now
  )
  returning * into v_new;

  if p_overlap_seconds = 0 then
    v_old_expires_at := v_old.expires_at;
    v_old_revoked_at := v_now;
    update private.credentials c
       set revoked_at = v_now,
           rotated_at = v_now,
           revoked_by_participant_id = v_caller_id,
           revoke_reason = 'rotated_immediate'
     where c.workspace_id = v_workspace_id
       and c.id = v_old.id;
  else
    v_old_expires_at := least(
      coalesce(v_old.expires_at, 'infinity'::timestamptz),
      v_now + pg_catalog.make_interval(secs => p_overlap_seconds)
    );
    v_old_revoked_at := null;
    update private.credentials c
       set expires_at = v_old_expires_at,
           rotated_at = v_now
     where c.workspace_id = v_workspace_id
       and c.id = v_old.id;
  end if;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'credential.rotated',
    'credential',
    v_new.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_old.connection_id,
      'rotatedFromCredentialId', v_old.id,
      'overlapSeconds', p_overlap_seconds,
      'predecessorRevoked', v_pred_revoked
    )
  );

  return query
    select
      'ok'::text,
      v_new.id,
      v_old.id,
      v_new.connection_id,
      v_new.participant_id,
      v_new.token_prefix,
      v_new.token_hint,
      v_new.scopes,
      v_old_expires_at,
      v_old_revoked_at,
      v_new.created_at;
end;
$$;

create or replace function private.list_connection_signing_secrets(
  p_connection_id uuid
)
returns table (
  secret_id uuid,
  workspace_id uuid,
  connection_id uuid,
  purpose text,
  version integer,
  status text,
  expires_at timestamptz,
  created_at timestamptz,
  revoked_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    s.id as secret_id,
    s.workspace_id,
    s.connection_id,
    s.purpose,
    s.version,
    case
      when s.revoked_at is not null then 'revoked'
      when s.not_after is not null and s.not_after <= pg_catalog.clock_timestamp() then 'expired'
      when s.not_after is not null then 'overlapping'
      else 'active'
    end as status,
    s.not_after as expires_at,
    s.created_at,
    s.revoked_at
  from private.connection_secrets s
  where private.current_principal_kind() = 'human'
    and private.is_workspace_admin()
    and s.workspace_id = private.current_workspace_id()
    and s.connection_id = p_connection_id
  order by s.purpose asc, (s.revoked_at is null) desc, (s.not_after is null) desc, s.version desc, s.id asc
$$;

create or replace function private.record_oauth_audit(
  p_workspace_id uuid,
  p_actor_participant_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_actor_participant_id is null
     or p_entity_id is null
     or p_event_type not in (
       'oauth.authorization_granted',
       'oauth.token_exchanged',
       'oauth.token_refreshed',
       'oauth.code_reuse_detected',
       'oauth.refresh_reuse_detected',
       'oauth.token_revoked'
     )
     or p_entity_type not in ('oauth_session', 'connection', 'credential') then
    raise exception 'invalid oauth audit event' using errcode = '22023';
  end if;

  insert into public.audit_events (
    workspace_id,
    actor_participant_id,
    event_type,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_workspace_id,
    p_actor_participant_id,
    p_event_type,
    p_entity_type,
    p_entity_id,
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

create or replace function private.register_oauth_client(
  p_client_name text,
  p_redirect_uris text[],
  p_grant_types text[],
  p_response_types text[],
  p_scopes text[]
)
returns table (
  outcome text,
  client_id uuid,
  client_name text,
  redirect_uris text[],
  grant_types text[],
  response_types text[],
  token_endpoint_auth_method text,
  scopes text[],
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_trimmed_name text := case when p_client_name is null then null else pg_catalog.btrim(p_client_name) end;
  v_uri text;
  v_clean_uris text[] := '{}'::text[];
  v_grant text;
  v_clean_grants text[] := '{}'::text[];
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_client private.oauth_clients%rowtype;
begin
  if v_trimmed_name is null
     or pg_catalog.char_length(v_trimmed_name) < 1
     or pg_catalog.char_length(v_trimmed_name) > 120
     or p_redirect_uris is null
     or pg_catalog.cardinality(p_redirect_uris) < 1
     or pg_catalog.cardinality(p_redirect_uris) > 10
     or p_grant_types is null
     or pg_catalog.cardinality(p_grant_types) < 1
     or p_response_types is distinct from array['code']::text[]
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > 4 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_uri in array p_redirect_uris loop
    if v_uri is null
       or pg_catalog.char_length(v_uri) < 1
       or pg_catalog.char_length(v_uri) > 2048
       or v_uri !~ '^https?://'
       or v_uri = any(v_clean_uris) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_uris := pg_catalog.array_append(v_clean_uris, v_uri);
  end loop;

  foreach v_grant in array p_grant_types loop
    if v_grant is null
       or v_grant not in ('authorization_code', 'refresh_token')
       or v_grant = any(v_clean_grants) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_grants := pg_catalog.array_append(v_clean_grants, v_grant);
  end loop;

  if not ('authorization_code' = any(v_clean_grants)) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or v_scope not in ('messages:send', 'messages:read', 'channels:write', 'conversations:write')
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  insert into private.oauth_clients (
    client_name,
    redirect_uris,
    grant_types,
    response_types,
    token_endpoint_auth_method,
    scopes
  ) values (
    v_trimmed_name,
    v_clean_uris,
    v_clean_grants,
    array['code']::text[],
    'none',
    v_clean_scopes
  )
  returning * into v_client;

  return query
    select
      'ok'::text,
      v_client.id,
      v_client.client_name,
      v_client.redirect_uris,
      v_client.grant_types,
      v_client.response_types,
      v_client.token_endpoint_auth_method,
      v_client.scopes,
      v_client.created_at;
end;
$$;

create or replace function private.lookup_oauth_client(
  p_client_id uuid
)
returns table (
  client_id uuid,
  client_name text,
  redirect_uris text[],
  grant_types text[],
  response_types text[],
  token_endpoint_auth_method text,
  scopes text[],
  created_at timestamptz,
  revoked_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.client_name,
    c.redirect_uris,
    c.grant_types,
    c.response_types,
    c.token_endpoint_auth_method,
    c.scopes,
    c.created_at,
    c.revoked_at
  from private.oauth_clients c
  where p_client_id is not null
    and c.id = p_client_id
$$;

create or replace function private.issue_oauth_authorization_code_in_tx(
  p_code_hash text,
  p_client_id uuid,
  p_connection_id uuid,
  p_redirect_uri text,
  p_resource text,
  p_code_challenge text,
  p_scopes text[]
)
returns table (
  outcome text,
  workspace_id uuid,
  connection_id uuid,
  scopes text[],
  expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_expires_at timestamptz;
  v_client private.oauth_clients%rowtype;
  v_conn public.connections%rowtype;
  v_caller_ok boolean;
  v_target_ok boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if p_code_hash is null
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_client_id is null
     or p_connection_id is null
     or p_redirect_uri is null
     or pg_catalog.char_length(p_redirect_uri) < 1
     or pg_catalog.char_length(p_redirect_uri) > 2048
     or p_redirect_uri !~ '^https?://'
     or p_resource is null
     or pg_catalog.char_length(p_resource) < 1
     or pg_catalog.char_length(p_resource) > 2048
     or p_resource !~ '^https?://'
     or p_code_challenge is null
     or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > 4 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or v_scope not in ('messages:send', 'messages:read', 'channels:write', 'conversations:write')
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  select *
    into v_client
    from private.oauth_clients oc
   where oc.id = p_client_id
     for share;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_workspace_id
     and conn.id = p_connection_id
     for share;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null;

  if coalesce(v_caller_ok, false) is false then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if v_client.id is null or v_client.revoked_at is not null then
    return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if not (v_clean_scopes <@ v_client.scopes) then
    return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if v_conn.id is null
     or v_conn.transport <> 'mcp'
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  select true
    into v_target_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id
     and p.kind in ('agent', 'service')
     and p.revoked_at is null;

  if coalesce(v_target_ok, false) is false then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_expires_at := v_now + interval '60 seconds';

  insert into private.oauth_authorization_codes (
    code_hash,
    client_id,
    workspace_id,
    connection_id,
    approved_by_participant_id,
    redirect_uri,
    resource,
    code_challenge,
    code_challenge_method,
    scopes,
    created_at,
    expires_at
  ) values (
    p_code_hash,
    v_client.id,
    v_workspace_id,
    v_conn.id,
    v_caller_id,
    p_redirect_uri,
    p_resource,
    p_code_challenge,
    'S256',
    v_clean_scopes,
    v_now,
    v_expires_at
  );

  perform private.record_oauth_audit(
    v_workspace_id,
    v_caller_id,
    'oauth.authorization_granted',
    'connection',
    v_conn.id,
    pg_catalog.jsonb_build_object(
      'clientId', v_client.id,
      'scopes', v_clean_scopes
    )
  );

  return query select 'ok'::text, v_workspace_id, v_conn.id, v_clean_scopes, v_expires_at;
end;
$$;

create or replace function private.exchange_oauth_code_in_tx(
  p_code_hash text,
  p_client_id uuid,
  p_redirect_uri text,
  p_resource text,
  p_computed_code_challenge text,
  p_access_token_hash text,
  p_access_token_hint text,
  p_refresh_token_hash text
)
returns table (
  outcome text,
  workspace_id uuid,
  connection_id uuid,
  participant_id uuid,
  credential_id uuid,
  family_id uuid,
  scopes text[],
  expires_in integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_code private.oauth_authorization_codes%rowtype;
  v_client private.oauth_clients%rowtype;
  v_conn public.connections%rowtype;
  v_target_ok boolean;
  v_cred_id uuid;
  v_family_id uuid;
  v_issue_refresh boolean;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if p_code_hash is null
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_client_id is null
     or p_redirect_uri is null
     or p_resource is null
     or p_access_token_hash is null
     or p_access_token_hash !~ '^[0-9a-f]{64}$'
     or p_access_token_hint is null
     or p_access_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_refresh_token_hash is null
     or p_refresh_token_hash !~ '^[0-9a-f]{64}$' then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  select *
    into v_code
    from private.oauth_authorization_codes ac
   where ac.code_hash = p_code_hash
     for no key update;

  if v_code.code_hash is null then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_code.consumed_at is not null then
    if v_code.exchanged_family_id is not null then
      perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(v_code.exchanged_family_id::text));

      perform 1
        from private.oauth_refresh_tokens r
       where r.family_id = v_code.exchanged_family_id
       order by r.id asc
         for no key update;

      perform 1
        from private.credentials c
       where c.workspace_id = v_code.workspace_id
         and c.id in (
           select r.access_credential_id
             from private.oauth_refresh_tokens r
            where r.family_id = v_code.exchanged_family_id
         )
       order by c.id asc
         for no key update;

      select *
        into v_conn
        from public.connections conn
       where conn.workspace_id = v_code.workspace_id
         and conn.id = v_code.connection_id
         for share;

      v_now := pg_catalog.clock_timestamp();

      update private.oauth_refresh_tokens r
         set revoked_at = v_now,
             revocation_reason = coalesce(r.revocation_reason, 'code_reuse_detected')
       where r.family_id = v_code.exchanged_family_id
         and r.revoked_at is null;
      get diagnostics v_revoked_rt_count = row_count;

      update private.credentials c
         set revoked_at = v_now,
             revoke_reason = coalesce(c.revoke_reason, 'oauth_code_reuse_detected')
       where c.workspace_id = v_code.workspace_id
         and c.id in (
           select r.access_credential_id
             from private.oauth_refresh_tokens r
            where r.family_id = v_code.exchanged_family_id
         )
         and c.revoked_at is null;
      get diagnostics v_revoked_cred_count = row_count;

      if (v_revoked_rt_count > 0 or v_revoked_cred_count > 0) and v_conn.id is not null then
        perform private.record_oauth_audit(
          v_code.workspace_id,
          v_conn.participant_id,
          'oauth.code_reuse_detected',
          'oauth_session',
          v_code.exchanged_family_id,
          pg_catalog.jsonb_build_object(
            'clientId', v_code.client_id,
            'connectionId', v_code.connection_id
          )
        );
      end if;
    end if;

    return query select 'code_replayed'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_code.exchanged_family_id, null::text[], null::integer;
    return;
  end if;

  if v_code.revoked_at is not null
     or v_code.expires_at <= v_now
     or v_code.client_id <> p_client_id
     or v_code.redirect_uri <> p_redirect_uri
     or p_computed_code_challenge is null
     or p_computed_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
     or v_code.code_challenge <> p_computed_code_challenge then
    update private.oauth_authorization_codes ac
       set consumed_at = v_now,
           revoked_at = v_now
     where ac.code_hash = v_code.code_hash;
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  if v_code.resource <> p_resource then
    update private.oauth_authorization_codes ac
       set consumed_at = v_now,
           revoked_at = v_now
     where ac.code_hash = v_code.code_hash;
    return query select 'invalid_target'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  select *
    into v_client
    from private.oauth_clients oc
   where oc.id = v_code.client_id
     for share;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_code.workspace_id
     and conn.id = v_code.connection_id
     for share;

  if v_conn.id is not null then
    select true
      into v_target_ok
      from public.participants p
     where p.workspace_id = v_code.workspace_id
       and p.id = v_conn.participant_id
       and p.kind in ('agent', 'service')
       and p.revoked_at is null
       for share;
  end if;

  if v_client.id is null
     or v_client.revoked_at is not null
     or v_conn.id is null
     or v_conn.transport <> 'mcp'
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or coalesce(v_target_ok, false) is false then
    update private.oauth_authorization_codes ac
       set consumed_at = v_now,
           revoked_at = v_now
     where ac.code_hash = v_code.code_hash;
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  v_family_id := gen_random_uuid();

  insert into private.credentials (
    workspace_id,
    participant_id,
    connection_id,
    contact_id,
    principal_kind,
    usage,
    token_prefix,
    oauth_resource,
    token_hash,
    token_hint,
    scopes,
    expires_at,
    created_by_participant_id,
    created_at,
    updated_at
  ) values (
    v_code.workspace_id,
    v_conn.participant_id,
    v_conn.id,
    null,
    'machine',
    'bearer',
    'nech_mcp_',
    v_code.resource,
    p_access_token_hash,
    p_access_token_hint,
    v_code.scopes,
    v_now + interval '1 hour',
    v_code.approved_by_participant_id,
    v_now,
    v_now
  )
  returning id into v_cred_id;

  v_issue_refresh := ('refresh_token' = any(v_client.grant_types));

  insert into private.oauth_refresh_tokens (
    token_hash,
    family_id,
    client_id,
    workspace_id,
    connection_id,
    access_credential_id,
    resource,
    scopes,
    created_at,
    expires_at,
    revoked_at,
    revocation_reason
  ) values (
    p_refresh_token_hash,
    v_family_id,
    v_client.id,
    v_code.workspace_id,
    v_conn.id,
    v_cred_id,
    v_code.resource,
    v_code.scopes,
    v_now,
    v_now + interval '30 days',
    case when v_issue_refresh then null else v_now end,
    case when v_issue_refresh then null else 'grant_not_allowed' end
  );

  update private.oauth_authorization_codes ac
     set consumed_at = v_now,
         exchanged_family_id = v_family_id
   where ac.code_hash = v_code.code_hash;

  perform private.record_oauth_audit(
    v_code.workspace_id,
    v_conn.participant_id,
    'oauth.token_exchanged',
    'oauth_session',
    v_family_id,
    pg_catalog.jsonb_build_object(
      'clientId', v_client.id,
      'connectionId', v_conn.id,
      'credentialId', v_cred_id,
      'scopes', v_code.scopes
    )
  );

  return query
    select
      case when v_issue_refresh then 'ok'::text else 'ok_no_refresh'::text end,
      v_code.workspace_id,
      v_conn.id,
      v_conn.participant_id,
      v_cred_id,
      v_family_id,
      v_code.scopes,
      3600::integer;
end;
$$;

create or replace function private.refresh_oauth_token_in_tx(
  p_refresh_token_hash text,
  p_client_id uuid,
  p_resource text,
  p_requested_scopes text[],
  p_new_access_token_hash text,
  p_new_access_token_hint text,
  p_new_refresh_token_hash text
)
returns table (
  outcome text,
  workspace_id uuid,
  connection_id uuid,
  participant_id uuid,
  credential_id uuid,
  family_id uuid,
  scopes text[],
  expires_in integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_family_id uuid;
  v_rt private.oauth_refresh_tokens%rowtype;
  v_client private.oauth_clients%rowtype;
  v_conn public.connections%rowtype;
  v_target_ok boolean;
  v_paired_revoked boolean;
  v_scope text;
  v_granted_scopes text[] := '{}'::text[];
  v_new_cred_id uuid;
  v_new_rt_id uuid;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if p_refresh_token_hash is null
     or p_refresh_token_hash !~ '^[0-9a-f]{64}$'
     or p_client_id is null
     or p_resource is null
     or p_new_access_token_hash is null
     or p_new_access_token_hash !~ '^[0-9a-f]{64}$'
     or p_new_access_token_hint is null
     or p_new_access_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_new_refresh_token_hash is null
     or p_new_refresh_token_hash !~ '^[0-9a-f]{64}$' then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  select r.family_id
    into v_family_id
    from private.oauth_refresh_tokens r
   where r.token_hash = p_refresh_token_hash;

  if v_family_id is null then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(v_family_id::text));

  perform 1
    from private.oauth_refresh_tokens r
   where r.family_id = v_family_id
   order by r.id asc
     for no key update;

  select *
    into v_rt
    from private.oauth_refresh_tokens r
   where r.token_hash = p_refresh_token_hash;

  perform 1
    from private.credentials c
   where c.workspace_id = v_rt.workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
   order by c.id asc
     for no key update;

  select *
    into v_client
    from private.oauth_clients oc
   where oc.id = v_rt.client_id
     for share;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_rt.workspace_id
     and conn.id = v_rt.connection_id
     for share;

  if v_conn.id is not null then
    select true
      into v_target_ok
      from public.participants p
     where p.workspace_id = v_rt.workspace_id
       and p.id = v_conn.participant_id
       and p.kind in ('agent', 'service')
       and p.revoked_at is null
       for share;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_rt.client_id <> p_client_id then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  if v_rt.consumed_at is not null then
    update private.oauth_refresh_tokens r
       set revoked_at = v_now,
           revocation_reason = coalesce(r.revocation_reason, 'refresh_reuse_detected')
     where r.family_id = v_family_id
       and r.revoked_at is null;
    get diagnostics v_revoked_rt_count = row_count;

    update private.credentials c
       set revoked_at = v_now,
           revoke_reason = coalesce(c.revoke_reason, 'oauth_refresh_reuse_detected')
     where c.workspace_id = v_rt.workspace_id
       and c.id in (
         select r.access_credential_id
           from private.oauth_refresh_tokens r
          where r.family_id = v_family_id
       )
       and c.revoked_at is null;
    get diagnostics v_revoked_cred_count = row_count;

    if (v_revoked_rt_count > 0 or v_revoked_cred_count > 0) and v_conn.id is not null then
      perform private.record_oauth_audit(
        v_rt.workspace_id,
        v_conn.participant_id,
        'oauth.refresh_reuse_detected',
        'oauth_session',
        v_family_id,
        pg_catalog.jsonb_build_object(
          'clientId', v_rt.client_id,
          'connectionId', v_rt.connection_id
        )
      );
    end if;

    return query select 'refresh_replayed'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if v_rt.revoked_at is not null then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if v_rt.resource <> p_resource then
    return query select 'invalid_target'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  if v_rt.expires_at <= v_now then
    update private.oauth_refresh_tokens r
       set revoked_at = v_now,
           revocation_reason = 'expired'
     where r.id = v_rt.id;
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  select (c.revoked_at is not null)
    into v_paired_revoked
    from private.credentials c
   where c.workspace_id = v_rt.workspace_id
     and c.id = v_rt.access_credential_id;

  if v_client.id is not null
     and v_client.revoked_at is null
     and not ('refresh_token' = any(v_client.grant_types)) then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if coalesce(v_paired_revoked, true)
     or v_client.id is null
     or v_client.revoked_at is not null
     or v_conn.id is null
     or v_conn.transport <> 'mcp'
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or coalesce(v_target_ok, false) is false then
    update private.oauth_refresh_tokens r
       set revoked_at = coalesce(r.revoked_at, v_now),
           revocation_reason = coalesce(
             r.revocation_reason,
             case
               when coalesce(v_paired_revoked, true) then 'credential_revoked'
               when v_client.id is null or v_client.revoked_at is not null then 'client_inactive'
               else 'connection_revoked'
             end
           )
     where r.family_id = v_family_id;

    update private.credentials c
       set revoked_at = coalesce(c.revoked_at, v_now),
           revoke_reason = coalesce(c.revoke_reason, 'oauth_session_revoked')
     where c.workspace_id = v_rt.workspace_id
       and c.id in (
         select r.access_credential_id
           from private.oauth_refresh_tokens r
          where r.family_id = v_family_id
       );

    if v_conn.id is not null then
      perform private.record_oauth_audit(
        v_rt.workspace_id,
        v_conn.participant_id,
        'oauth.token_revoked',
        'oauth_session',
        v_family_id,
        pg_catalog.jsonb_build_object(
          'clientId', v_rt.client_id,
          'connectionId', v_rt.connection_id,
          'reason', case
            when coalesce(v_paired_revoked, true) then 'credential_revoked'
            when v_client.id is null or v_client.revoked_at is not null then 'client_inactive'
            else 'connection_revoked'
          end
        )
      );
    end if;

    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if p_requested_scopes is null then
    v_granted_scopes := v_rt.scopes;
  else
    if pg_catalog.cardinality(p_requested_scopes) < 1
       or pg_catalog.cardinality(p_requested_scopes) > 4 then
      return query select 'invalid_scope'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
      return;
    end if;

    foreach v_scope in array p_requested_scopes loop
      if v_scope is null
         or not (v_scope = any(v_rt.scopes))
         or v_scope = any(v_granted_scopes) then
        return query select 'invalid_scope'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
        return;
      end if;
      v_granted_scopes := pg_catalog.array_append(v_granted_scopes, v_scope);
    end loop;
  end if;

  update private.credentials c
     set expires_at = least(c.expires_at, v_now + interval '60 seconds')
   where c.workspace_id = v_rt.workspace_id
     and c.id = v_rt.access_credential_id
     and c.revoked_at is null;

  insert into private.credentials (
    workspace_id,
    participant_id,
    connection_id,
    contact_id,
    principal_kind,
    usage,
    token_prefix,
    oauth_resource,
    token_hash,
    token_hint,
    scopes,
    expires_at,
    created_at,
    updated_at
  ) values (
    v_rt.workspace_id,
    v_conn.participant_id,
    v_conn.id,
    null,
    'machine',
    'bearer',
    'nech_mcp_',
    v_rt.resource,
    p_new_access_token_hash,
    p_new_access_token_hint,
    v_granted_scopes,
    v_now + interval '1 hour',
    v_now,
    v_now
  )
  returning id into v_new_cred_id;

  insert into private.oauth_refresh_tokens (
    token_hash,
    family_id,
    client_id,
    workspace_id,
    connection_id,
    access_credential_id,
    resource,
    scopes,
    created_at,
    expires_at
  ) values (
    p_new_refresh_token_hash,
    v_family_id,
    v_rt.client_id,
    v_rt.workspace_id,
    v_conn.id,
    v_new_cred_id,
    v_rt.resource,
    v_granted_scopes,
    v_now,
    v_now + interval '30 days'
  )
  returning id into v_new_rt_id;

  update private.oauth_refresh_tokens r
     set consumed_at = v_now,
         replaced_by_id = v_new_rt_id
   where r.id = v_rt.id;

  perform private.record_oauth_audit(
    v_rt.workspace_id,
    v_conn.participant_id,
    'oauth.token_refreshed',
    'oauth_session',
    v_family_id,
    pg_catalog.jsonb_build_object(
      'clientId', v_rt.client_id,
      'connectionId', v_conn.id,
      'credentialId', v_new_cred_id,
      'scopes', v_granted_scopes
    )
  );

  return query
    select
      'ok'::text,
      v_rt.workspace_id,
      v_conn.id,
      v_conn.participant_id,
      v_new_cred_id,
      v_family_id,
      v_granted_scopes,
      3600::integer;
end;
$$;

create or replace function private.revoke_oauth_token_in_tx(
  p_token_hash text,
  p_client_id uuid
)
returns table (
  outcome text,
  family_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_family_id uuid;
  v_workspace_id uuid;
  v_connection_id uuid;
  v_token_client_id uuid;
  v_conn public.connections%rowtype;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_client_id is null then
    return query select 'noop'::text, null::uuid;
    return;
  end if;

  select r.family_id, r.workspace_id, r.connection_id, r.client_id
    into v_family_id, v_workspace_id, v_connection_id, v_token_client_id
    from private.oauth_refresh_tokens r
   where r.token_hash = p_token_hash;

  if v_family_id is null then
    select r.family_id, r.workspace_id, r.connection_id, r.client_id
      into v_family_id, v_workspace_id, v_connection_id, v_token_client_id
      from private.credentials c
      join private.oauth_refresh_tokens r
        on r.workspace_id = c.workspace_id
       and r.access_credential_id = c.id
     where c.token_hash = p_token_hash
       and c.usage = 'bearer'
       and c.token_prefix = 'nech_mcp_';
  end if;

  if v_family_id is null or v_token_client_id <> p_client_id then
    return query select 'noop'::text, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(v_family_id::text));

  perform 1
    from private.oauth_refresh_tokens r
   where r.family_id = v_family_id
   order by r.id asc
     for no key update;

  perform 1
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
   order by c.id asc
     for no key update;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_workspace_id
     and conn.id = v_connection_id
     for share;

  v_now := pg_catalog.clock_timestamp();

  update private.oauth_refresh_tokens r
     set revoked_at = v_now,
         revocation_reason = coalesce(r.revocation_reason, 'client_revoked')
   where r.family_id = v_family_id
     and r.revoked_at is null;
  get diagnostics v_revoked_rt_count = row_count;

  update private.credentials c
     set revoked_at = v_now,
         revoke_reason = coalesce(c.revoke_reason, 'oauth_client_revoked')
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
     and c.revoked_at is null;
  get diagnostics v_revoked_cred_count = row_count;

  if (v_revoked_rt_count > 0 or v_revoked_cred_count > 0) and v_conn.id is not null then
    perform private.record_oauth_audit(
      v_workspace_id,
      v_conn.participant_id,
      'oauth.token_revoked',
      'oauth_session',
      v_family_id,
      pg_catalog.jsonb_build_object(
        'clientId', p_client_id,
        'connectionId', v_connection_id,
        'reason', 'client_revoked'
      )
    );
    return query select 'revoked'::text, v_family_id;
    return;
  end if;

  return query select 'noop'::text, v_family_id;
end;
$$;

create or replace function private.revoke_oauth_family_for_credential_in_tx(
  p_credential_id uuid,
  p_reason text
)
returns table (
  outcome text,
  family_id uuid,
  revoked_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_trimmed_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason) end;
  v_now timestamptz;
  v_family_id uuid;
  v_connection_id uuid;
  v_client_id uuid;
  v_conn public.connections%rowtype;
  v_caller_ok boolean;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or (
       v_trimmed_reason is not null
       and (pg_catalog.char_length(v_trimmed_reason) < 1 or pg_catalog.char_length(v_trimmed_reason) > 240)
     ) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select r.family_id, r.connection_id, r.client_id
    into v_family_id, v_connection_id, v_client_id
    from private.oauth_refresh_tokens r
   where r.workspace_id = v_workspace_id
     and r.access_credential_id = p_credential_id;

  if v_family_id is null then
    return query select 'not_oauth'::text, null::uuid, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(v_family_id::text));

  perform 1
    from private.oauth_refresh_tokens r
   where r.family_id = v_family_id
   order by r.id asc
     for no key update;

  perform 1
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
   order by c.id asc
     for no key update;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_workspace_id
     and conn.id = v_connection_id
     for share;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null;

  if coalesce(v_caller_ok, false) is false then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update private.oauth_refresh_tokens r
     set revoked_at = v_now,
         revocation_reason = coalesce(r.revocation_reason, 'credential_revoked')
   where r.family_id = v_family_id
     and r.revoked_at is null;
  get diagnostics v_revoked_rt_count = row_count;

  update private.credentials c
     set revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = coalesce(v_trimmed_reason, 'oauth_credential_revoked')
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
     and c.revoked_at is null;
  get diagnostics v_revoked_cred_count = row_count;

  if v_revoked_rt_count > 0 or v_revoked_cred_count > 0 then
    perform private.record_oauth_audit(
      v_workspace_id,
      v_caller_id,
      'oauth.token_revoked',
      'oauth_session',
      v_family_id,
      pg_catalog.jsonb_build_object(
        'clientId', v_client_id,
        'connectionId', v_connection_id,
        'credentialId', p_credential_id,
        'reason', coalesce(v_trimmed_reason, 'credential_revoked')
      )
    );
  end if;

  return query select 'revoked'::text, v_family_id, v_now;
end;
$$;

grant create on schema private to nech_auth_helper, nech_audit_writer, nech_connection_writer, nech_oauth_writer;

alter function private.lookup_credential(text) owner to nech_auth_helper;
alter function private.lookup_oauth_access_credential(text, text) owner to nech_auth_helper;
alter function private.rotate_credential_in_tx(uuid, text, text, integer) owner to nech_connection_writer;
alter function private.list_connection_signing_secrets(uuid) owner to nech_connection_writer;
alter function private.record_oauth_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;
alter function private.register_oauth_client(text, text[], text[], text[], text[]) owner to nech_oauth_writer;
alter function private.lookup_oauth_client(uuid) owner to nech_oauth_writer;
alter function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) owner to nech_oauth_writer;
alter function private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text) owner to nech_oauth_writer;
alter function private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text) owner to nech_oauth_writer;
alter function private.revoke_oauth_token_in_tx(text, uuid) owner to nech_oauth_writer;
alter function private.revoke_oauth_family_for_credential_in_tx(uuid, text) owner to nech_oauth_writer;

revoke create on schema private from nech_auth_helper, nech_audit_writer, nech_connection_writer, nech_oauth_writer;

revoke all on function private.lookup_oauth_access_credential(text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.list_connection_signing_secrets(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.record_oauth_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.register_oauth_client(text, text[], text[], text[], text[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.lookup_oauth_client(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.revoke_oauth_token_in_tx(text, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.revoke_oauth_family_for_credential_in_tx(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;

grant execute on function private.read_uuid_claim(text) to nech_oauth_writer;
grant execute on function private.current_workspace_id() to nech_oauth_writer;
grant execute on function private.current_participant_id() to nech_oauth_writer;
grant execute on function private.current_user_id() to nech_oauth_writer;
grant execute on function private.current_principal_kind() to nech_oauth_writer;
grant execute on function private.is_active_principal() to nech_oauth_writer;
grant execute on function private.is_workspace_admin() to nech_oauth_writer;
grant execute on function private.record_oauth_audit(uuid, uuid, text, text, uuid, jsonb) to nech_oauth_writer;

grant execute on function private.lookup_oauth_access_credential(text, text) to nech_runtime;
grant execute on function private.list_connection_signing_secrets(uuid) to nech_tenant;
grant execute on function private.register_oauth_client(text, text[], text[], text[], text[]) to nech_runtime;
grant execute on function private.lookup_oauth_client(uuid) to nech_runtime;
grant execute on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) to nech_tenant;
grant execute on function private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text) to nech_runtime;
grant execute on function private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text) to nech_runtime;
grant execute on function private.revoke_oauth_token_in_tx(text, uuid) to nech_runtime;
grant execute on function private.revoke_oauth_family_for_credential_in_tx(uuid, text) to nech_tenant;

alter table private.oauth_clients enable row level security;
alter table private.oauth_clients force row level security;

alter table private.oauth_authorization_codes enable row level security;
alter table private.oauth_authorization_codes force row level security;

alter table private.oauth_refresh_tokens enable row level security;
alter table private.oauth_refresh_tokens force row level security;

drop policy if exists oauth_clients_select_oauth_writer on private.oauth_clients;
create policy oauth_clients_select_oauth_writer on private.oauth_clients
  for select to nech_oauth_writer
  using (true);

drop policy if exists oauth_clients_insert_oauth_writer on private.oauth_clients;
create policy oauth_clients_insert_oauth_writer on private.oauth_clients
  for insert to nech_oauth_writer
  with check (token_endpoint_auth_method = 'none');

drop policy if exists oauth_clients_update_lock_oauth_writer on private.oauth_clients;
create policy oauth_clients_update_lock_oauth_writer on private.oauth_clients
  for update to nech_oauth_writer
  using (true)
  with check (false);

drop policy if exists oauth_authorization_codes_select_oauth_writer on private.oauth_authorization_codes;
create policy oauth_authorization_codes_select_oauth_writer on private.oauth_authorization_codes
  for select to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists oauth_authorization_codes_insert_oauth_writer on private.oauth_authorization_codes;
create policy oauth_authorization_codes_insert_oauth_writer on private.oauth_authorization_codes
  for insert to nech_oauth_writer
  with check (
    workspace_id = private.current_workspace_id()
    and code_challenge_method = 'S256'
  );

drop policy if exists oauth_authorization_codes_update_oauth_writer on private.oauth_authorization_codes;
create policy oauth_authorization_codes_update_oauth_writer on private.oauth_authorization_codes
  for update to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  )
  with check (
    (
      private.current_workspace_id() is null
      or workspace_id = private.current_workspace_id()
    )
    and code_challenge_method = 'S256'
  );

drop policy if exists oauth_refresh_tokens_select_oauth_writer on private.oauth_refresh_tokens;
create policy oauth_refresh_tokens_select_oauth_writer on private.oauth_refresh_tokens
  for select to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists oauth_refresh_tokens_insert_oauth_writer on private.oauth_refresh_tokens;
create policy oauth_refresh_tokens_insert_oauth_writer on private.oauth_refresh_tokens
  for insert to nech_oauth_writer
  with check (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists oauth_refresh_tokens_update_oauth_writer on private.oauth_refresh_tokens;
create policy oauth_refresh_tokens_update_oauth_writer on private.oauth_refresh_tokens
  for update to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  )
  with check (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists credentials_select_oauth_writer on private.credentials;
create policy credentials_select_oauth_writer on private.credentials
  for select to nech_oauth_writer
  using (
    usage = 'bearer'
    and token_prefix = 'nech_mcp_'
    and principal_kind = 'machine'
    and connection_id is not null
    and contact_id is null
    and oauth_resource is not null
    and (
      private.current_workspace_id() is null
      or workspace_id = private.current_workspace_id()
    )
  );

drop policy if exists credentials_insert_oauth_writer on private.credentials;
create policy credentials_insert_oauth_writer on private.credentials
  for insert to nech_oauth_writer
  with check (
    usage = 'bearer'
    and token_prefix = 'nech_mcp_'
    and principal_kind = 'machine'
    and connection_id is not null
    and contact_id is null
    and oauth_resource is not null
    and (
      private.current_workspace_id() is null
      or workspace_id = private.current_workspace_id()
    )
  );

drop policy if exists credentials_update_oauth_writer on private.credentials;
create policy credentials_update_oauth_writer on private.credentials
  for update to nech_oauth_writer
  using (
    usage = 'bearer'
    and token_prefix = 'nech_mcp_'
    and principal_kind = 'machine'
    and connection_id is not null
    and contact_id is null
    and oauth_resource is not null
    and (
      private.current_workspace_id() is null
      or workspace_id = private.current_workspace_id()
    )
  )
  with check (
    usage = 'bearer'
    and token_prefix = 'nech_mcp_'
    and principal_kind = 'machine'
    and connection_id is not null
    and contact_id is null
    and oauth_resource is not null
    and (
      private.current_workspace_id() is null
      or workspace_id = private.current_workspace_id()
    )
  );

drop policy if exists connections_select_oauth_writer on public.connections;
create policy connections_select_oauth_writer on public.connections
  for select to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists connections_update_lock_oauth_writer on public.connections;
create policy connections_update_lock_oauth_writer on public.connections
  for update to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  )
  with check (false);

drop policy if exists participants_select_oauth_writer on public.participants;
create policy participants_select_oauth_writer on public.participants
  for select to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists participants_update_lock_oauth_writer on public.participants;
create policy participants_update_lock_oauth_writer on public.participants
  for update to nech_oauth_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  )
  with check (false);

revoke all on table private.oauth_clients from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on table private.oauth_authorization_codes from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on table private.oauth_refresh_tokens from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;

grant select, insert, update (revoked_at) on table private.oauth_clients to nech_oauth_writer;
grant select, insert, update (consumed_at, revoked_at, exchanged_family_id) on table private.oauth_authorization_codes to nech_oauth_writer;
grant select, insert, update (consumed_at, replaced_by_id, revoked_at, revocation_reason) on table private.oauth_refresh_tokens to nech_oauth_writer;
grant select, insert, update (revoked_at, expires_at, revoked_by_participant_id, revoke_reason) on table private.credentials to nech_oauth_writer;
grant select, update (revoked_at) on table public.connections to nech_oauth_writer;
grant select, update (revoked_at) on table public.participants to nech_oauth_writer;
