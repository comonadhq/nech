set lock_timeout = '5s';

create or replace function private.is_valid_public_https_uri(
  p_uri text,
  p_allow_fragment boolean
)
returns boolean
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  v_after text;
  v_authority text;
  v_colon_pos integer;
  v_host text;
  v_port_str text;
  v_port integer;
  v_labels text[];
  v_label text;
  v_tld text;
begin
  if p_uri is null
     or pg_catalog.char_length(p_uri) < 1
     or pg_catalog.char_length(p_uri) > 2048
     or p_uri !~ '^[\x21-\x7e]+$'
     or p_uri ~ '["<>`{}|^\\*]'
     or (not coalesce(p_allow_fragment, false) and pg_catalog.strpos(p_uri, '#') > 0)
     or pg_catalog.left(p_uri, 8) <> 'https://' then
    return false;
  end if;

  v_after := pg_catalog.substr(p_uri, 9);
  if v_after = '' or pg_catalog.left(v_after, 1) in ('/', '?', '#') then
    return false;
  end if;

  v_authority := pg_catalog.substring(v_after, '^[^/?#]+');
  if v_authority is null
     or v_authority = ''
     or pg_catalog.strpos(v_authority, '@') > 0
     or pg_catalog.strpos(v_authority, '[') > 0
     or pg_catalog.strpos(v_authority, ']') > 0 then
    return false;
  end if;

  v_colon_pos := pg_catalog.strpos(v_authority, ':');
  if v_colon_pos > 0 then
    v_host := pg_catalog.lower(pg_catalog.left(v_authority, v_colon_pos - 1));
    v_port_str := pg_catalog.substr(v_authority, v_colon_pos + 1);
    if v_port_str !~ '^[1-9][0-9]{0,4}$' then
      return false;
    end if;
    v_port := v_port_str::integer;
    if v_port < 1 or v_port > 65535 then
      return false;
    end if;
  else
    v_host := pg_catalog.lower(v_authority);
  end if;

  if pg_catalog.char_length(v_host) < 3
     or pg_catalog.char_length(v_host) > 253
     or pg_catalog.left(v_host, 1) = '.'
     or pg_catalog.right(v_host, 1) = '.'
     or pg_catalog.strpos(v_host, '..') > 0
     or v_host ~ '^(0x[0-9a-f]+|[0-9]+)(\.(0x[0-9a-f]+|[0-9]+)){0,3}$' then
    return false;
  end if;

  v_labels := pg_catalog.string_to_array(v_host, '.');
  if pg_catalog.cardinality(v_labels) < 2 then
    return false;
  end if;

  foreach v_label in array v_labels loop
    if v_label !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' then
      return false;
    end if;
  end loop;

  v_tld := v_labels[pg_catalog.cardinality(v_labels)];
  if v_tld ~ '^[0-9]+$' then
    return false;
  end if;

  if v_host ~ '^(.*\.)?(localhost|local|internal|home\.arpa|localdomain|lan|test|example|invalid|onion|alt|arpa)$' then
    return false;
  end if;

  return true;
end;
$$;

alter table private.oauth_clients
  add column if not exists logo_uri text null,
  add column if not exists client_uri text null,
  add column if not exists policy_uri text null,
  add column if not exists tos_uri text null;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_logo_uri_check;
alter table private.oauth_clients
  add constraint oauth_clients_logo_uri_check
  check (logo_uri is null or private.is_valid_public_https_uri(logo_uri, false)) not valid;
alter table private.oauth_clients validate constraint oauth_clients_logo_uri_check;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_client_uri_check;
alter table private.oauth_clients
  add constraint oauth_clients_client_uri_check
  check (client_uri is null or private.is_valid_public_https_uri(client_uri, true)) not valid;
alter table private.oauth_clients validate constraint oauth_clients_client_uri_check;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_policy_uri_check;
alter table private.oauth_clients
  add constraint oauth_clients_policy_uri_check
  check (policy_uri is null or private.is_valid_public_https_uri(policy_uri, true)) not valid;
alter table private.oauth_clients validate constraint oauth_clients_policy_uri_check;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_tos_uri_check;
alter table private.oauth_clients
  add constraint oauth_clients_tos_uri_check
  check (tos_uri is null or private.is_valid_public_https_uri(tos_uri, true)) not valid;
alter table private.oauth_clients validate constraint oauth_clients_tos_uri_check;

drop function if exists private.register_oauth_client(text, text[], text[], text[], text[]);
drop function if exists private.register_oauth_client(text, text[], text[], text[], text[], text, text, text, text);

create or replace function private.register_oauth_client(
  p_client_name text,
  p_redirect_uris text[],
  p_grant_types text[],
  p_response_types text[],
  p_scopes text[],
  p_logo_uri text default null,
  p_client_uri text default null,
  p_policy_uri text default null,
  p_tos_uri text default null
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
  created_at timestamptz,
  logo_uri text,
  client_uri text,
  policy_uri text,
  tos_uri text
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
  v_allowed_scopes text[] := private.participant_scopes();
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
     or pg_catalog.cardinality(p_scopes) > pg_catalog.cardinality(v_allowed_scopes)
     or (p_logo_uri is not null and not private.is_valid_public_https_uri(p_logo_uri, false))
     or (p_client_uri is not null and not private.is_valid_public_https_uri(p_client_uri, true))
     or (p_policy_uri is not null and not private.is_valid_public_https_uri(p_policy_uri, true))
     or (p_tos_uri is not null and not private.is_valid_public_https_uri(p_tos_uri, true)) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::text, null::text, null::text, null::text;
    return;
  end if;

  foreach v_uri in array p_redirect_uris loop
    if v_uri is null
       or pg_catalog.char_length(v_uri) < 1
       or pg_catalog.char_length(v_uri) > 2048
       or (v_uri !~ '^https?://' and v_uri <> 'cursor://anysphere.cursor-mcp/oauth/callback')
       or v_uri = any(v_clean_uris) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::text, null::text, null::text, null::text;
      return;
    end if;
    v_clean_uris := pg_catalog.array_append(v_clean_uris, v_uri);
  end loop;

  foreach v_grant in array p_grant_types loop
    if v_grant is null
       or v_grant not in ('authorization_code', 'refresh_token')
       or v_grant = any(v_clean_grants) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::text, null::text, null::text, null::text;
      return;
    end if;
    v_clean_grants := pg_catalog.array_append(v_clean_grants, v_grant);
  end loop;

  if not ('authorization_code' = any(v_clean_grants)) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::text, null::text, null::text, null::text;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::text, null::text, null::text, null::text;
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
    scopes,
    logo_uri,
    client_uri,
    policy_uri,
    tos_uri
  ) values (
    v_trimmed_name,
    v_clean_uris,
    v_clean_grants,
    array['code']::text[],
    'none',
    v_clean_scopes,
    p_logo_uri,
    p_client_uri,
    p_policy_uri,
    p_tos_uri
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
      v_client.created_at,
      v_client.logo_uri,
      v_client.client_uri,
      v_client.policy_uri,
      v_client.tos_uri;
end;
$$;

drop function if exists private.lookup_oauth_client(uuid);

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
  revoked_at timestamptz,
  logo_uri text,
  client_uri text,
  policy_uri text,
  tos_uri text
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
    c.revoked_at,
    c.logo_uri,
    c.client_uri,
    c.policy_uri,
    c.tos_uri
  from private.oauth_clients c
  where p_client_id is not null
    and c.id = p_client_id
$$;

grant create on schema private to nech_oauth_writer;

alter function private.is_valid_public_https_uri(text, boolean) owner to nech_oauth_writer;
alter function private.register_oauth_client(text, text[], text[], text[], text[], text, text, text, text) owner to nech_oauth_writer;
alter function private.lookup_oauth_client(uuid) owner to nech_oauth_writer;

revoke create on schema private from nech_oauth_writer;

revoke all on function private.is_valid_public_https_uri(text, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.register_oauth_client(text, text[], text[], text[], text[], text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.lookup_oauth_client(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;

grant execute on function private.register_oauth_client(text, text[], text[], text[], text[], text, text, text, text) to nech_runtime;
grant execute on function private.lookup_oauth_client(uuid) to nech_runtime;

reset lock_timeout;
