set lock_timeout = '5s';

create or replace function private.is_valid_cimd_client_id_uri(
  p_uri text
)
returns boolean
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  v_after text;
  v_slash_pos integer;
  v_authority text;
  v_labels text[];
  v_label text;
  v_tld text;
  v_path text;
  v_segments text[];
  v_segment text;
  v_has_non_empty boolean := false;
begin
  if p_uri is null
     or pg_catalog.char_length(p_uri) < 12
     or pg_catalog.char_length(p_uri) > 2048
     or p_uri !~ '^[\x21-\x7e]+$'
     or p_uri ~ '["<>`{}|^\\*]'
     or pg_catalog.strpos(p_uri, '?') > 0
     or pg_catalog.strpos(p_uri, '#') > 0
     or pg_catalog.left(p_uri, 8) <> 'https://' then
    return false;
  end if;

  v_after := pg_catalog.substr(p_uri, 9);
  v_slash_pos := pg_catalog.strpos(v_after, '/');
  if v_slash_pos <= 1 then
    return false;
  end if;

  v_authority := pg_catalog.left(v_after, v_slash_pos - 1);
  if v_authority is null
     or v_authority = ''
     or pg_catalog.strpos(v_authority, '@') > 0
     or pg_catalog.strpos(v_authority, ':') > 0
     or pg_catalog.strpos(v_authority, '[') > 0
     or pg_catalog.strpos(v_authority, ']') > 0
     or v_authority <> pg_catalog.lower(v_authority) then
    return false;
  end if;

  if pg_catalog.char_length(v_authority) < 3
     or pg_catalog.char_length(v_authority) > 253
     or pg_catalog.left(v_authority, 1) = '.'
     or pg_catalog.right(v_authority, 1) = '.'
     or pg_catalog.strpos(v_authority, '..') > 0
     or v_authority ~ '^(0x[0-9a-f]+|[0-9]+)(\.(0x[0-9a-f]+|[0-9]+)){0,3}$' then
    return false;
  end if;

  v_labels := pg_catalog.string_to_array(v_authority, '.');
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

  if v_authority ~ '^(.*\.)?(localhost|local|internal|home\.arpa|localdomain|lan|test|example|invalid|onion|alt|arpa)$' then
    return false;
  end if;

  v_path := pg_catalog.substr(v_after, v_slash_pos);
  if pg_catalog.char_length(v_path) < 2
     or pg_catalog.strpos(v_path, '//') > 0
     or v_path ~ '%([^0-9A-Fa-f]|[0-9A-Fa-f]([^0-9A-Fa-f]|$)|$)'
     or v_path ~* '%(00|2e|2f|5c)' then
    return false;
  end if;

  v_segments := pg_catalog.string_to_array(pg_catalog.substr(v_path, 2), '/');
  foreach v_segment in array v_segments loop
    if v_segment = '.' or v_segment = '..' then
      return false;
    end if;
    if v_segment <> '' then
      v_has_non_empty := true;
    end if;
  end loop;

  if not v_has_non_empty then
    return false;
  end if;

  return true;
end;
$$;

alter table private.oauth_clients
  add column if not exists client_id_uri text null,
  add column if not exists metadata_cache_mode text null,
  add column if not exists metadata_cache_freshness_source text null,
  add column if not exists metadata_cache_max_age_seconds integer null,
  add column if not exists metadata_etag text null,
  add column if not exists metadata_last_modified text null,
  add column if not exists metadata_cached_at timestamptz null,
  add column if not exists metadata_expires_at timestamptz null;

create unique index if not exists oauth_clients_client_id_uri_key
  on private.oauth_clients (client_id_uri)
  where client_id_uri is not null;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_client_id_uri_check;
alter table private.oauth_clients
  add constraint oauth_clients_client_id_uri_check
  check (client_id_uri is null or private.is_valid_cimd_client_id_uri(client_id_uri)) not valid;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_metadata_cache_mode_check;
alter table private.oauth_clients
  add constraint oauth_clients_metadata_cache_mode_check
  check (
    (client_id_uri is null and metadata_cache_mode is null)
    or (
      client_id_uri is not null
      and metadata_cache_mode is not null
      and metadata_cache_mode in ('cacheable', 'revalidate', 'no_store')
    )
  ) not valid;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_metadata_timestamps_check;
alter table private.oauth_clients
  add constraint oauth_clients_metadata_timestamps_check
  check (
    (client_id_uri is null and metadata_cached_at is null and metadata_expires_at is null)
    or (
      client_id_uri is not null
      and metadata_cache_mode is not null
      and metadata_cached_at is not null
      and metadata_expires_at is not null
      and metadata_expires_at >= metadata_cached_at
      and (
        metadata_cache_mode = 'cacheable'
        or metadata_expires_at = metadata_cached_at
      )
    )
  ) not valid;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_metadata_validators_check;
alter table private.oauth_clients
  add constraint oauth_clients_metadata_validators_check
  check (
    (
      metadata_etag is null
      or (
        client_id_uri is not null
        and metadata_cache_mode is not null
        and metadata_cache_mode <> 'no_store'
        and pg_catalog.char_length(metadata_etag) between 1 and 512
      )
    )
    and (
      metadata_last_modified is null
      or (
        client_id_uri is not null
        and metadata_cache_mode is not null
        and metadata_cache_mode <> 'no_store'
        and pg_catalog.char_length(metadata_last_modified) between 1 and 128
      )
    )
  ) not valid;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_metadata_max_age_check;
alter table private.oauth_clients
  add constraint oauth_clients_metadata_max_age_check
  check (
    metadata_cache_max_age_seconds is null
    or (
      client_id_uri is not null
      and metadata_cache_mode is not null
      and (
        (
          metadata_cache_mode = 'cacheable'
          and metadata_cache_max_age_seconds >= 1
          and metadata_cache_max_age_seconds <= 2147483647
        )
        or (
          metadata_cache_mode = 'revalidate'
          and metadata_cache_max_age_seconds >= 0
          and metadata_cache_max_age_seconds <= 2147483647
        )
      )
    )
  ) not valid;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_metadata_freshness_source_check;
alter table private.oauth_clients
  add constraint oauth_clients_metadata_freshness_source_check
  check (
    (client_id_uri is null and metadata_cache_freshness_source is null)
    or (
      client_id_uri is not null
      and metadata_cache_mode is not null
      and metadata_cache_freshness_source is not null
      and metadata_cache_freshness_source in ('max_age', 'revalidate_directive', 'expires', 'default', 'no_store')
      and (
        (
          metadata_cache_freshness_source = 'no_store'
          and metadata_cache_mode = 'no_store'
          and metadata_cache_max_age_seconds is null
        )
        or (
          metadata_cache_freshness_source = 'revalidate_directive'
          and metadata_cache_mode = 'revalidate'
          and metadata_cache_max_age_seconds is not distinct from 0
        )
        or (
          metadata_cache_freshness_source = 'max_age'
          and metadata_cache_mode in ('cacheable', 'revalidate')
          and metadata_cache_max_age_seconds is not null
          and metadata_cache_max_age_seconds >= 1
        )
        or (
          metadata_cache_freshness_source in ('expires', 'default')
          and metadata_cache_mode in ('cacheable', 'revalidate')
          and metadata_cache_max_age_seconds is null
        )
      )
    )
  ) not valid;

drop policy if exists oauth_clients_update_lock_oauth_writer on private.oauth_clients;
create policy oauth_clients_update_lock_oauth_writer on private.oauth_clients
  for update to nech_oauth_writer
  using (client_id_uri is null)
  with check (false);

drop policy if exists oauth_clients_update_cimd_oauth_writer on private.oauth_clients;
create policy oauth_clients_update_cimd_oauth_writer on private.oauth_clients
  for update to nech_oauth_writer
  using (client_id_uri is not null and revoked_at is null)
  with check (
    client_id_uri is not null
    and revoked_at is null
    and token_endpoint_auth_method = 'none'
  );

revoke update on table private.oauth_clients from nech_oauth_writer;
grant update (
  client_name,
  redirect_uris,
  grant_types,
  response_types,
  scopes,
  logo_uri,
  client_uri,
  policy_uri,
  tos_uri,
  metadata_cache_mode,
  metadata_cache_freshness_source,
  metadata_cache_max_age_seconds,
  metadata_etag,
  metadata_last_modified,
  metadata_cached_at,
  metadata_expires_at
) on table private.oauth_clients to nech_oauth_writer;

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
    and c.client_id_uri is null
$$;

create or replace function private.cimd_oauth_client_row_version(
  p_client private.oauth_clients
)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_array(
          p_client.client_name,
          p_client.redirect_uris,
          p_client.grant_types,
          p_client.response_types,
          p_client.scopes,
          p_client.logo_uri,
          p_client.client_uri,
          p_client.policy_uri,
          p_client.tos_uri,
          p_client.metadata_cache_mode,
          p_client.metadata_cache_freshness_source,
          p_client.metadata_cache_max_age_seconds,
          p_client.metadata_etag,
          p_client.metadata_last_modified,
          pg_catalog.to_char(
            p_client.metadata_cached_at at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
          ),
          pg_catalog.to_char(
            p_client.metadata_expires_at at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
          )
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );
$$;

drop function if exists private.lookup_oauth_client_by_uri(text);

create or replace function private.lookup_oauth_client_by_uri(
  p_client_id_uri text
)
returns table (
  client_id uuid,
  client_id_uri text,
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
  tos_uri text,
  metadata_cache_mode text,
  metadata_cache_freshness_source text,
  metadata_cache_max_age_seconds integer,
  metadata_etag text,
  metadata_last_modified text,
  metadata_cached_at timestamptz,
  metadata_expires_at timestamptz,
  metadata_row_version text
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.client_id_uri,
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
    c.tos_uri,
    c.metadata_cache_mode,
    c.metadata_cache_freshness_source,
    c.metadata_cache_max_age_seconds,
    c.metadata_etag,
    c.metadata_last_modified,
    c.metadata_cached_at,
    c.metadata_expires_at,
    private.cimd_oauth_client_row_version(c)
  from private.oauth_clients c
  where p_client_id_uri is not null
    and c.client_id_uri = p_client_id_uri
$$;

drop function if exists private.upsert_cimd_oauth_client(text, text, text[], text[], text[], text[], text, text, text, text, text, text, text, timestamptz, timestamptz);
drop function if exists private.upsert_cimd_oauth_client(text, text, text[], text[], text[], text[], text, text, text, text, text, text, text, timestamptz, timestamptz, integer);
drop function if exists private.upsert_cimd_oauth_client(text, text, text[], text[], text[], text[], text, text, text, text, text, text, text, timestamptz, timestamptz, integer, text);
drop function if exists private.upsert_cimd_oauth_client(text, text, text[], text[], text[], text[], text, text, text, text, text, text, text, timestamptz, timestamptz, integer, text, text);

create or replace function private.upsert_cimd_oauth_client(
  p_client_id_uri text,
  p_client_name text,
  p_redirect_uris text[],
  p_grant_types text[],
  p_response_types text[],
  p_scopes text[],
  p_logo_uri text,
  p_client_uri text,
  p_policy_uri text,
  p_tos_uri text,
  p_metadata_cache_mode text,
  p_metadata_etag text,
  p_metadata_last_modified text,
  p_metadata_cached_at timestamptz,
  p_metadata_expires_at timestamptz,
  p_metadata_cache_max_age_seconds integer default null,
  p_expected_row_version text default null,
  p_metadata_cache_freshness_source text default null
)
returns table (
  outcome text,
  client_id uuid,
  client_id_uri text,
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
  tos_uri text,
  metadata_cache_mode text,
  metadata_cache_freshness_source text,
  metadata_cache_max_age_seconds integer,
  metadata_etag text,
  metadata_last_modified text,
  metadata_cached_at timestamptz,
  metadata_expires_at timestamptz,
  metadata_row_version text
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
  v_max_age integer := case when p_metadata_cache_mode = 'no_store' then null else p_metadata_cache_max_age_seconds end;
  v_freshness_source text := coalesce(
    p_metadata_cache_freshness_source,
    case
      when p_metadata_cache_mode = 'no_store' then 'no_store'
      when p_metadata_cache_max_age_seconds = 0 then 'revalidate_directive'
      when p_metadata_cache_max_age_seconds is not null then 'max_age'
      else 'default'
    end
  );
  v_etag text := case when p_metadata_cache_mode = 'no_store' then null else p_metadata_etag end;
  v_last_modified text := case when p_metadata_cache_mode = 'no_store' then null else p_metadata_last_modified end;
  v_existing private.oauth_clients%rowtype;
  v_client private.oauth_clients%rowtype;
begin
  if p_client_id_uri is null
     or not private.is_valid_cimd_client_id_uri(p_client_id_uri)
     or v_trimmed_name is null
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
     or (p_tos_uri is not null and not private.is_valid_public_https_uri(p_tos_uri, true))
     or p_metadata_cache_mode is null
     or p_metadata_cache_mode not in ('cacheable', 'revalidate', 'no_store')
     or (
       v_max_age is not null
       and (
         v_max_age < 0
         or v_max_age > 2147483647
         or (p_metadata_cache_mode = 'cacheable' and v_max_age < 1)
       )
     )
     or v_freshness_source is null
     or v_freshness_source not in ('max_age', 'revalidate_directive', 'expires', 'default', 'no_store')
     or (v_freshness_source = 'no_store' and (p_metadata_cache_mode <> 'no_store' or v_max_age is not null))
     or (v_freshness_source = 'revalidate_directive' and (p_metadata_cache_mode <> 'revalidate' or v_max_age is distinct from 0))
     or (v_freshness_source = 'max_age' and (p_metadata_cache_mode not in ('cacheable', 'revalidate') or v_max_age is null or v_max_age < 1))
     or (v_freshness_source in ('expires', 'default') and (p_metadata_cache_mode not in ('cacheable', 'revalidate') or v_max_age is not null))
     or p_metadata_cached_at is null
     or p_metadata_expires_at is null
     or p_metadata_expires_at < p_metadata_cached_at
     or (p_metadata_cache_mode <> 'cacheable' and p_metadata_expires_at <> p_metadata_cached_at)
     or (v_etag is not null and (pg_catalog.char_length(v_etag) < 1 or pg_catalog.char_length(v_etag) > 512))
     or (v_last_modified is not null and (pg_catalog.char_length(v_last_modified) < 1 or pg_catalog.char_length(v_last_modified) > 128))
     or (p_expected_row_version is not null and p_expected_row_version <> 'absent' and p_expected_row_version !~ '^[0-9a-f]{64}$') then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  foreach v_uri in array p_redirect_uris loop
    if v_uri is null
       or pg_catalog.char_length(v_uri) < 1
       or pg_catalog.char_length(v_uri) > 2048
       or (v_uri !~ '^https?://' and v_uri <> 'cursor://anysphere.cursor-mcp/oauth/callback')
       or v_uri = any(v_clean_uris) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;
    v_clean_uris := pg_catalog.array_append(v_clean_uris, v_uri);
  end loop;

  foreach v_grant in array p_grant_types loop
    if v_grant is null
       or v_grant not in ('authorization_code', 'refresh_token')
       or v_grant = any(v_clean_grants) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;
    v_clean_grants := pg_catalog.array_append(v_clean_grants, v_grant);
  end loop;

  if not ('authorization_code' = any(v_clean_grants)) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(9093, pg_catalog.hashtext(p_client_id_uri));

  select *
    into v_existing
    from private.oauth_clients oc
   where oc.client_id_uri = p_client_id_uri;

  if found then
    if v_existing.revoked_at is not null then
      return query select 'revoked'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;

    if p_expected_row_version is not null
       and (
         p_expected_row_version = 'absent'
         or private.cimd_oauth_client_row_version(v_existing) is distinct from p_expected_row_version
       ) then
      return query select 'conflict'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;

    update private.oauth_clients oc
       set client_name = v_trimmed_name,
           redirect_uris = v_clean_uris,
           grant_types = v_clean_grants,
           response_types = array['code']::text[],
           scopes = v_clean_scopes,
           logo_uri = p_logo_uri,
           client_uri = p_client_uri,
           policy_uri = p_policy_uri,
           tos_uri = p_tos_uri,
           metadata_cache_mode = p_metadata_cache_mode,
           metadata_cache_freshness_source = v_freshness_source,
           metadata_cache_max_age_seconds = v_max_age,
           metadata_etag = v_etag,
           metadata_last_modified = v_last_modified,
           metadata_cached_at = p_metadata_cached_at,
           metadata_expires_at = p_metadata_expires_at
     where oc.id = v_existing.id
       and oc.revoked_at is null
     returning * into v_client;

    if not found then
      return query select 'revoked'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;
  else
    if p_expected_row_version is not null and p_expected_row_version <> 'absent' then
      return query select 'conflict'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;

    insert into private.oauth_clients (
      client_id_uri,
      client_name,
      redirect_uris,
      grant_types,
      response_types,
      token_endpoint_auth_method,
      scopes,
      logo_uri,
      client_uri,
      policy_uri,
      tos_uri,
      metadata_cache_mode,
      metadata_cache_freshness_source,
      metadata_cache_max_age_seconds,
      metadata_etag,
      metadata_last_modified,
      metadata_cached_at,
      metadata_expires_at
    ) values (
      p_client_id_uri,
      v_trimmed_name,
      v_clean_uris,
      v_clean_grants,
      array['code']::text[],
      'none',
      v_clean_scopes,
      p_logo_uri,
      p_client_uri,
      p_policy_uri,
      p_tos_uri,
      p_metadata_cache_mode,
      v_freshness_source,
      v_max_age,
      v_etag,
      v_last_modified,
      p_metadata_cached_at,
      p_metadata_expires_at
    )
    returning * into v_client;
  end if;

  return query
    select
      'ok'::text,
      v_client.id,
      v_client.client_id_uri,
      v_client.client_name,
      v_client.redirect_uris,
      v_client.grant_types,
      v_client.response_types,
      v_client.token_endpoint_auth_method,
      v_client.scopes,
      v_client.created_at,
      v_client.revoked_at,
      v_client.logo_uri,
      v_client.client_uri,
      v_client.policy_uri,
      v_client.tos_uri,
      v_client.metadata_cache_mode,
      v_client.metadata_cache_freshness_source,
      v_client.metadata_cache_max_age_seconds,
      v_client.metadata_etag,
      v_client.metadata_last_modified,
      v_client.metadata_cached_at,
      v_client.metadata_expires_at,
      private.cimd_oauth_client_row_version(v_client);
end;
$$;

drop function if exists private.touch_cimd_oauth_client_cache(text, text, text, text, timestamptz, timestamptz);
drop function if exists private.touch_cimd_oauth_client_cache(text, text, text, text, timestamptz, timestamptz, integer);
drop function if exists private.touch_cimd_oauth_client_cache(text, text, text, text, timestamptz, timestamptz, integer, text);
drop function if exists private.touch_cimd_oauth_client_cache(text, text, text, text, timestamptz, timestamptz, integer, text, text);

create or replace function private.touch_cimd_oauth_client_cache(
  p_client_id_uri text,
  p_metadata_cache_mode text,
  p_metadata_etag text,
  p_metadata_last_modified text,
  p_metadata_cached_at timestamptz,
  p_metadata_expires_at timestamptz,
  p_metadata_cache_max_age_seconds integer default null,
  p_expected_row_version text default null,
  p_metadata_cache_freshness_source text default null
)
returns table (
  outcome text,
  client_id uuid,
  client_id_uri text,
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
  tos_uri text,
  metadata_cache_mode text,
  metadata_cache_freshness_source text,
  metadata_cache_max_age_seconds integer,
  metadata_etag text,
  metadata_last_modified text,
  metadata_cached_at timestamptz,
  metadata_expires_at timestamptz,
  metadata_row_version text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_max_age integer := case when p_metadata_cache_mode = 'no_store' then null else p_metadata_cache_max_age_seconds end;
  v_freshness_source text := coalesce(
    p_metadata_cache_freshness_source,
    case
      when p_metadata_cache_mode = 'no_store' then 'no_store'
      when p_metadata_cache_max_age_seconds = 0 then 'revalidate_directive'
      when p_metadata_cache_max_age_seconds is not null then 'max_age'
      else 'default'
    end
  );
  v_etag text := case when p_metadata_cache_mode = 'no_store' then null else p_metadata_etag end;
  v_last_modified text := case when p_metadata_cache_mode = 'no_store' then null else p_metadata_last_modified end;
  v_existing private.oauth_clients%rowtype;
  v_client private.oauth_clients%rowtype;
begin
  if p_client_id_uri is null
     or not private.is_valid_cimd_client_id_uri(p_client_id_uri)
     or p_metadata_cache_mode is null
     or p_metadata_cache_mode not in ('cacheable', 'revalidate', 'no_store')
     or (
       v_max_age is not null
       and (
         v_max_age < 0
         or v_max_age > 2147483647
         or (p_metadata_cache_mode = 'cacheable' and v_max_age < 1)
       )
     )
     or v_freshness_source is null
     or v_freshness_source not in ('max_age', 'revalidate_directive', 'expires', 'default', 'no_store')
     or (v_freshness_source = 'no_store' and (p_metadata_cache_mode <> 'no_store' or v_max_age is not null))
     or (v_freshness_source = 'revalidate_directive' and (p_metadata_cache_mode <> 'revalidate' or v_max_age is distinct from 0))
     or (v_freshness_source = 'max_age' and (p_metadata_cache_mode not in ('cacheable', 'revalidate') or v_max_age is null or v_max_age < 1))
     or (v_freshness_source in ('expires', 'default') and (p_metadata_cache_mode not in ('cacheable', 'revalidate') or v_max_age is not null))
     or p_metadata_cached_at is null
     or p_metadata_expires_at is null
     or p_metadata_expires_at < p_metadata_cached_at
     or (p_metadata_cache_mode <> 'cacheable' and p_metadata_expires_at <> p_metadata_cached_at)
     or (v_etag is not null and (pg_catalog.char_length(v_etag) < 1 or pg_catalog.char_length(v_etag) > 512))
     or (v_last_modified is not null and (pg_catalog.char_length(v_last_modified) < 1 or pg_catalog.char_length(v_last_modified) > 128))
     or (p_expected_row_version is not null and p_expected_row_version !~ '^[0-9a-f]{64}$') then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9093, pg_catalog.hashtext(p_client_id_uri));

  select *
    into v_existing
    from private.oauth_clients oc
   where oc.client_id_uri = p_client_id_uri;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  if v_existing.revoked_at is not null then
    return query select 'revoked'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  if p_expected_row_version is not null
     and private.cimd_oauth_client_row_version(v_existing) is distinct from p_expected_row_version then
    return query select 'conflict'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  update private.oauth_clients oc
     set metadata_cache_mode = p_metadata_cache_mode,
         metadata_cache_freshness_source = v_freshness_source,
         metadata_cache_max_age_seconds = v_max_age,
         metadata_etag = v_etag,
         metadata_last_modified = v_last_modified,
         metadata_cached_at = p_metadata_cached_at,
         metadata_expires_at = p_metadata_expires_at
   where oc.id = v_existing.id
     and oc.revoked_at is null
   returning * into v_client;

  if not found then
    return query select 'revoked'::text, null::uuid, null::text, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz, null::timestamptz, null::text, null::text, null::text, null::text, null::text, null::text, null::integer, null::text, null::text, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  return query
    select
      'ok'::text,
      v_client.id,
      v_client.client_id_uri,
      v_client.client_name,
      v_client.redirect_uris,
      v_client.grant_types,
      v_client.response_types,
      v_client.token_endpoint_auth_method,
      v_client.scopes,
      v_client.created_at,
      v_client.revoked_at,
      v_client.logo_uri,
      v_client.client_uri,
      v_client.policy_uri,
      v_client.tos_uri,
      v_client.metadata_cache_mode,
      v_client.metadata_cache_freshness_source,
      v_client.metadata_cache_max_age_seconds,
      v_client.metadata_etag,
      v_client.metadata_last_modified,
      v_client.metadata_cached_at,
      v_client.metadata_expires_at,
      private.cimd_oauth_client_row_version(v_client);
end;
$$;

drop function if exists private.lock_cimd_oauth_client_in_tx(text, boolean);

create or replace function private.lock_cimd_oauth_client_in_tx(
  p_client_id_uri text,
  p_for_update boolean default false
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return 'forbidden';
  end if;

  if p_client_id_uri is null
     or not private.is_valid_cimd_client_id_uri(p_client_id_uri) then
    return 'invalid_input';
  end if;

  if coalesce(p_for_update, false) then
    perform pg_catalog.pg_advisory_xact_lock(9093, pg_catalog.hashtext(p_client_id_uri));

    perform 1
      from private.oauth_clients oc
     where oc.client_id_uri = p_client_id_uri
       for update;
  else
    perform 1
      from private.oauth_clients oc
     where oc.client_id_uri = p_client_id_uri
       for share;
  end if;

  return 'ok';
end;
$$;

drop function if exists private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]);
drop function if exists private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[], text);
drop function if exists private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[], text, jsonb);

create or replace function private.issue_oauth_authorization_code_in_tx(
  p_code_hash text,
  p_client_id uuid,
  p_connection_id uuid,
  p_redirect_uri text,
  p_resource text,
  p_code_challenge text,
  p_scopes text[],
  p_client_id_uri text default null,
  p_cimd_anchor jsonb default null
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
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_anchor_kind text;
  v_anchor_name text;
  v_anchor_raw_uris text[];
  v_anchor_clean_uris text[] := '{}'::text[];
  v_anchor_raw_grants text[];
  v_anchor_clean_grants text[] := '{}'::text[];
  v_anchor_raw_responses text[];
  v_anchor_raw_scopes text[];
  v_anchor_clean_scopes text[] := '{}'::text[];
  v_anchor_logo_uri text;
  v_anchor_client_uri text;
  v_anchor_policy_uri text;
  v_anchor_tos_uri text;
  v_anchor_cache_mode text;
  v_anchor_freshness_source text;
  v_anchor_max_age_seconds integer;
  v_anchor_etag text;
  v_anchor_last_modified text;
  v_anchor_cached_at timestamptz;
  v_anchor_expires_at timestamptz;
  v_expected_row_version text;
  v_uri text;
  v_grant text;
  v_effective_client_scopes text[];
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if p_code_hash is null
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or (p_client_id is null) = (p_client_id_uri is null)
     or (p_client_id_uri is not null and not private.is_valid_cimd_client_id_uri(p_client_id_uri))
     or (p_cimd_anchor is not null and (p_client_id_uri is null or pg_catalog.jsonb_typeof(p_cimd_anchor) is distinct from 'object'))
     or p_connection_id is null
     or p_redirect_uri is null
     or pg_catalog.char_length(p_redirect_uri) < 1
     or pg_catalog.char_length(p_redirect_uri) > 2048
     or (p_redirect_uri !~ '^https?://' and p_redirect_uri <> 'cursor://anysphere.cursor-mcp/oauth/callback')
     or p_resource is null
     or pg_catalog.char_length(p_resource) < 1
     or pg_catalog.char_length(p_resource) > 2048
     or p_resource !~ '^https?://'
     or p_code_challenge is null
     or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > pg_catalog.cardinality(v_allowed_scopes) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  if p_cimd_anchor is not null then
    if pg_catalog.jsonb_typeof(p_cimd_anchor->'kind') is distinct from 'string'
       or pg_catalog.jsonb_typeof(p_cimd_anchor->'expectedRowVersion') is distinct from 'string' then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;

    v_anchor_kind := p_cimd_anchor->>'kind';
    v_expected_row_version := p_cimd_anchor->>'expectedRowVersion';
    if v_anchor_kind is null
       or v_anchor_kind not in ('verify', 'upsert', 'touch')
       or v_expected_row_version is null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;

    if v_anchor_kind = 'verify' then
      if v_expected_row_version !~ '^[0-9a-f]{64}$' then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;

      select *
        into v_client
        from private.oauth_clients oc
       where oc.client_id_uri = p_client_id_uri
         for share;
    else
      if pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataCacheMode') is distinct from 'string'
         or pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataCacheFreshnessSource') is distinct from 'string'
         or pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataCachedAt') is distinct from 'string'
         or pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataExpiresAt') is distinct from 'string'
         or (p_cimd_anchor ? 'metadataEtag' and coalesce(pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataEtag'), '') not in ('null', 'string'))
         or (p_cimd_anchor ? 'metadataLastModified' and coalesce(pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataLastModified'), '') not in ('null', 'string'))
         or (p_cimd_anchor ? 'metadataCacheMaxAgeSeconds' and coalesce(pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataCacheMaxAgeSeconds'), '') not in ('null', 'number')) then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;

      v_anchor_cache_mode := p_cimd_anchor->>'metadataCacheMode';
      v_anchor_freshness_source := p_cimd_anchor->>'metadataCacheFreshnessSource';
      v_anchor_etag := case when v_anchor_cache_mode = 'no_store' then null else p_cimd_anchor->>'metadataEtag' end;
      v_anchor_last_modified := case when v_anchor_cache_mode = 'no_store' then null else p_cimd_anchor->>'metadataLastModified' end;

      begin
        if v_anchor_cache_mode = 'no_store'
           or not (p_cimd_anchor ? 'metadataCacheMaxAgeSeconds')
           or pg_catalog.jsonb_typeof(p_cimd_anchor->'metadataCacheMaxAgeSeconds') = 'null' then
          v_anchor_max_age_seconds := null;
        else
          if (p_cimd_anchor->>'metadataCacheMaxAgeSeconds') !~ '^[0-9]+$' then
            return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
            return;
          end if;
          v_anchor_max_age_seconds := (p_cimd_anchor->>'metadataCacheMaxAgeSeconds')::integer;
        end if;
        v_anchor_cached_at := (p_cimd_anchor->>'metadataCachedAt')::timestamptz;
        v_anchor_expires_at := (p_cimd_anchor->>'metadataExpiresAt')::timestamptz;
      exception when others then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end;

      if v_anchor_cache_mode is null
         or v_anchor_cache_mode not in ('cacheable', 'revalidate', 'no_store')
         or (
           v_anchor_max_age_seconds is not null
           and (
             v_anchor_max_age_seconds < 0
             or v_anchor_max_age_seconds > 2147483647
             or (v_anchor_cache_mode = 'cacheable' and v_anchor_max_age_seconds < 1)
           )
         )
         or v_anchor_freshness_source is null
         or v_anchor_freshness_source not in ('max_age', 'revalidate_directive', 'expires', 'default', 'no_store')
         or (v_anchor_freshness_source = 'no_store' and (v_anchor_cache_mode <> 'no_store' or v_anchor_max_age_seconds is not null))
         or (v_anchor_freshness_source = 'revalidate_directive' and (v_anchor_cache_mode <> 'revalidate' or v_anchor_max_age_seconds is distinct from 0))
         or (v_anchor_freshness_source = 'max_age' and (v_anchor_cache_mode not in ('cacheable', 'revalidate') or v_anchor_max_age_seconds is null or v_anchor_max_age_seconds < 1))
         or (v_anchor_freshness_source in ('expires', 'default') and (v_anchor_cache_mode not in ('cacheable', 'revalidate') or v_anchor_max_age_seconds is not null))
         or v_anchor_cached_at is null
         or v_anchor_expires_at is null
         or v_anchor_expires_at < v_anchor_cached_at
         or (v_anchor_cache_mode <> 'cacheable' and v_anchor_expires_at <> v_anchor_cached_at)
         or (v_anchor_etag is not null and (pg_catalog.char_length(v_anchor_etag) < 1 or pg_catalog.char_length(v_anchor_etag) > 512))
         or (v_anchor_last_modified is not null and (pg_catalog.char_length(v_anchor_last_modified) < 1 or pg_catalog.char_length(v_anchor_last_modified) > 128)) then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;

      if v_anchor_kind = 'touch' then
        if v_expected_row_version !~ '^[0-9a-f]{64}$' then
          return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
          return;
        end if;
      else
        if (v_expected_row_version <> 'absent' and v_expected_row_version !~ '^[0-9a-f]{64}$')
           or pg_catalog.jsonb_typeof(p_cimd_anchor->'clientName') is distinct from 'string'
           or pg_catalog.jsonb_typeof(p_cimd_anchor->'redirectUris') is distinct from 'array'
           or pg_catalog.jsonb_typeof(p_cimd_anchor->'grantTypes') is distinct from 'array'
           or pg_catalog.jsonb_typeof(p_cimd_anchor->'responseTypes') is distinct from 'array'
           or pg_catalog.jsonb_typeof(p_cimd_anchor->'scopes') is distinct from 'array'
           or (p_cimd_anchor ? 'logoUri' and coalesce(pg_catalog.jsonb_typeof(p_cimd_anchor->'logoUri'), '') not in ('null', 'string'))
           or (p_cimd_anchor ? 'clientUri' and coalesce(pg_catalog.jsonb_typeof(p_cimd_anchor->'clientUri'), '') not in ('null', 'string'))
           or (p_cimd_anchor ? 'policyUri' and coalesce(pg_catalog.jsonb_typeof(p_cimd_anchor->'policyUri'), '') not in ('null', 'string'))
           or (p_cimd_anchor ? 'tosUri' and coalesce(pg_catalog.jsonb_typeof(p_cimd_anchor->'tosUri'), '') not in ('null', 'string')) then
          return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
          return;
        end if;

        if exists (select 1 from pg_catalog.jsonb_array_elements(p_cimd_anchor->'redirectUris') el where pg_catalog.jsonb_typeof(el) is distinct from 'string')
           or exists (select 1 from pg_catalog.jsonb_array_elements(p_cimd_anchor->'grantTypes') el where pg_catalog.jsonb_typeof(el) is distinct from 'string')
           or exists (select 1 from pg_catalog.jsonb_array_elements(p_cimd_anchor->'responseTypes') el where pg_catalog.jsonb_typeof(el) is distinct from 'string')
           or exists (select 1 from pg_catalog.jsonb_array_elements(p_cimd_anchor->'scopes') el where pg_catalog.jsonb_typeof(el) is distinct from 'string') then
          return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
          return;
        end if;

        v_anchor_name := pg_catalog.btrim(p_cimd_anchor->>'clientName');
        select pg_catalog.array_agg(el) into v_anchor_raw_uris from pg_catalog.jsonb_array_elements_text(p_cimd_anchor->'redirectUris') el;
        select pg_catalog.array_agg(el) into v_anchor_raw_grants from pg_catalog.jsonb_array_elements_text(p_cimd_anchor->'grantTypes') el;
        select pg_catalog.array_agg(el) into v_anchor_raw_responses from pg_catalog.jsonb_array_elements_text(p_cimd_anchor->'responseTypes') el;
        select pg_catalog.array_agg(el) into v_anchor_raw_scopes from pg_catalog.jsonb_array_elements_text(p_cimd_anchor->'scopes') el;
        v_anchor_logo_uri := p_cimd_anchor->>'logoUri';
        v_anchor_client_uri := p_cimd_anchor->>'clientUri';
        v_anchor_policy_uri := p_cimd_anchor->>'policyUri';
        v_anchor_tos_uri := p_cimd_anchor->>'tosUri';

        if v_anchor_name is null
           or pg_catalog.char_length(v_anchor_name) < 1
           or pg_catalog.char_length(v_anchor_name) > 120
           or v_anchor_raw_uris is null
           or pg_catalog.cardinality(v_anchor_raw_uris) < 1
           or pg_catalog.cardinality(v_anchor_raw_uris) > 10
           or v_anchor_raw_grants is null
           or pg_catalog.cardinality(v_anchor_raw_grants) < 1
           or v_anchor_raw_responses is distinct from array['code']::text[]
           or v_anchor_raw_scopes is null
           or pg_catalog.cardinality(v_anchor_raw_scopes) < 1
           or pg_catalog.cardinality(v_anchor_raw_scopes) > pg_catalog.cardinality(v_allowed_scopes)
           or (v_anchor_logo_uri is not null and not private.is_valid_public_https_uri(v_anchor_logo_uri, false))
           or (v_anchor_client_uri is not null and not private.is_valid_public_https_uri(v_anchor_client_uri, true))
           or (v_anchor_policy_uri is not null and not private.is_valid_public_https_uri(v_anchor_policy_uri, true))
           or (v_anchor_tos_uri is not null and not private.is_valid_public_https_uri(v_anchor_tos_uri, true)) then
          return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
          return;
        end if;

        foreach v_uri in array v_anchor_raw_uris loop
          if v_uri is null
             or pg_catalog.char_length(v_uri) < 1
             or pg_catalog.char_length(v_uri) > 2048
             or (v_uri !~ '^https?://' and v_uri <> 'cursor://anysphere.cursor-mcp/oauth/callback')
             or v_uri = any(v_anchor_clean_uris) then
            return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
            return;
          end if;
          v_anchor_clean_uris := pg_catalog.array_append(v_anchor_clean_uris, v_uri);
        end loop;

        foreach v_grant in array v_anchor_raw_grants loop
          if v_grant is null
             or v_grant not in ('authorization_code', 'refresh_token')
             or v_grant = any(v_anchor_clean_grants) then
            return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
            return;
          end if;
          v_anchor_clean_grants := pg_catalog.array_append(v_anchor_clean_grants, v_grant);
        end loop;

        if not ('authorization_code' = any(v_anchor_clean_grants)) then
          return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
          return;
        end if;

        foreach v_scope in array v_anchor_raw_scopes loop
          if v_scope is null
             or not (v_scope = any(v_allowed_scopes))
             or v_scope = any(v_anchor_clean_scopes) then
            return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
            return;
          end if;
          v_anchor_clean_scopes := pg_catalog.array_append(v_anchor_clean_scopes, v_scope);
        end loop;
      end if;

      perform pg_catalog.pg_advisory_xact_lock(9093, pg_catalog.hashtext(p_client_id_uri));

      select *
        into v_client
        from private.oauth_clients oc
       where oc.client_id_uri = p_client_id_uri;
    end if;
  elsif p_client_id_uri is not null then
    select *
      into v_client
      from private.oauth_clients oc
     where oc.client_id_uri = p_client_id_uri
       for share;
  else
    select *
      into v_client
      from private.oauth_clients oc
     where oc.id = p_client_id
       and oc.client_id_uri is null
       for share;
  end if;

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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if p_cimd_anchor is not null then
    if v_anchor_kind in ('verify', 'touch') then
      if v_client.id is null or v_client.revoked_at is not null then
        return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;
      if private.cimd_oauth_client_row_version(v_client) is distinct from v_expected_row_version then
        return query select 'conflict'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;
      v_effective_client_scopes := v_client.scopes;
    else
      if v_client.id is not null and v_client.revoked_at is not null then
        return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;
      if v_expected_row_version = 'absent' then
        if v_client.id is not null then
          return query select 'conflict'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
          return;
        end if;
      elsif v_client.id is null
            or private.cimd_oauth_client_row_version(v_client) is distinct from v_expected_row_version then
        return query select 'conflict'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;
      v_effective_client_scopes := v_anchor_clean_scopes;
    end if;
  else
    if v_client.id is null or v_client.revoked_at is not null then
      return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
    v_effective_client_scopes := v_client.scopes;
  end if;

  if not (v_clean_scopes <@ v_effective_client_scopes) then
    return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if v_conn.id is null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id
     and p.revoked_at is null;
  v_target_found := found;

  if v_caller.role = 'member' then
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
  else
    if v_conn.transport <> 'mcp'
       or not v_target_found
       or v_target.kind not in ('agent', 'service') then
      return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
  end if;

  if p_cimd_anchor is not null and v_anchor_kind <> 'verify' then
    if v_anchor_kind = 'touch' then
      update private.oauth_clients oc
         set metadata_cache_mode = v_anchor_cache_mode,
             metadata_cache_freshness_source = v_anchor_freshness_source,
             metadata_cache_max_age_seconds = v_anchor_max_age_seconds,
             metadata_etag = v_anchor_etag,
             metadata_last_modified = v_anchor_last_modified,
             metadata_cached_at = v_anchor_cached_at,
             metadata_expires_at = v_anchor_expires_at
       where oc.id = v_client.id
         and oc.revoked_at is null
       returning * into v_client;

      if not found then
        return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;
    elsif v_client.id is not null then
      update private.oauth_clients oc
         set client_name = v_anchor_name,
             redirect_uris = v_anchor_clean_uris,
             grant_types = v_anchor_clean_grants,
             response_types = array['code']::text[],
             scopes = v_anchor_clean_scopes,
             logo_uri = v_anchor_logo_uri,
             client_uri = v_anchor_client_uri,
             policy_uri = v_anchor_policy_uri,
             tos_uri = v_anchor_tos_uri,
             metadata_cache_mode = v_anchor_cache_mode,
             metadata_cache_freshness_source = v_anchor_freshness_source,
             metadata_cache_max_age_seconds = v_anchor_max_age_seconds,
             metadata_etag = v_anchor_etag,
             metadata_last_modified = v_anchor_last_modified,
             metadata_cached_at = v_anchor_cached_at,
             metadata_expires_at = v_anchor_expires_at
       where oc.id = v_client.id
         and oc.revoked_at is null
       returning * into v_client;

      if not found then
        return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
        return;
      end if;
    else
      insert into private.oauth_clients (
        client_id_uri,
        client_name,
        redirect_uris,
        grant_types,
        response_types,
        token_endpoint_auth_method,
        scopes,
        logo_uri,
        client_uri,
        policy_uri,
        tos_uri,
        metadata_cache_mode,
        metadata_cache_freshness_source,
        metadata_cache_max_age_seconds,
        metadata_etag,
        metadata_last_modified,
        metadata_cached_at,
        metadata_expires_at
      ) values (
        p_client_id_uri,
        v_anchor_name,
        v_anchor_clean_uris,
        v_anchor_clean_grants,
        array['code']::text[],
        'none',
        v_anchor_clean_scopes,
        v_anchor_logo_uri,
        v_anchor_client_uri,
        v_anchor_policy_uri,
        v_anchor_tos_uri,
        v_anchor_cache_mode,
        v_anchor_freshness_source,
        v_anchor_max_age_seconds,
        v_anchor_etag,
        v_anchor_last_modified,
        v_anchor_cached_at,
        v_anchor_expires_at
      )
      returning * into v_client;
    end if;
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
      'clientId', coalesce(v_client.client_id_uri, v_client.id::text),
      'scopes', v_clean_scopes
    )
  );

  return query
    select
      'ok'::text,
      v_workspace_id,
      v_conn.id,
      v_clean_scopes,
      v_expires_at;
end;
$$;

drop function if exists private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text);
drop function if exists private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text, text);

create or replace function private.exchange_oauth_code_in_tx(
  p_code_hash text,
  p_client_id uuid,
  p_redirect_uri text,
  p_resource text,
  p_computed_code_challenge text,
  p_access_token_hash text,
  p_access_token_hint text,
  p_refresh_token_hash text,
  p_client_id_uri text default null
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
  v_client_matches boolean := false;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if p_code_hash is null
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or (p_client_id is null) = (p_client_id_uri is null)
     or (p_client_id_uri is not null and not private.is_valid_cimd_client_id_uri(p_client_id_uri))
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
            'clientId', coalesce(v_client.client_id_uri, v_code.client_id::text),
            'connectionId', v_code.connection_id
          )
        );
      end if;
    end if;

    return query select 'code_replayed'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_code.exchanged_family_id, null::text[], null::integer;
    return;
  end if;

  select *
    into v_client
    from private.oauth_clients oc
   where oc.id = v_code.client_id
     for share;

  if p_client_id_uri is not null then
    v_client_matches := (
      v_client.id is not null
      and v_client.client_id_uri is not null
      and v_client.client_id_uri = p_client_id_uri
    );
  else
    v_client_matches := (
      v_client.id is not null
      and v_client.client_id_uri is null
      and v_code.client_id = p_client_id
    );
  end if;

  if v_code.revoked_at is not null
     or v_code.expires_at <= v_now
     or v_client_matches is not true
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
      'clientId', coalesce(v_client.client_id_uri, v_client.id::text),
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

drop function if exists private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text);
drop function if exists private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text, text);

create or replace function private.refresh_oauth_token_in_tx(
  p_refresh_token_hash text,
  p_client_id uuid,
  p_resource text,
  p_requested_scopes text[],
  p_new_access_token_hash text,
  p_new_access_token_hint text,
  p_new_refresh_token_hash text,
  p_client_id_uri text default null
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
  v_allowed_scopes text[] := private.participant_scopes();
  v_new_cred_id uuid;
  v_new_rt_id uuid;
  v_client_matches boolean := false;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if p_refresh_token_hash is null
     or p_refresh_token_hash !~ '^[0-9a-f]{64}$'
     or (p_client_id is null) = (p_client_id_uri is null)
     or (p_client_id_uri is not null and not private.is_valid_cimd_client_id_uri(p_client_id_uri))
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

  if p_client_id_uri is not null then
    v_client_matches := (
      v_client.id is not null
      and v_client.client_id_uri is not null
      and v_client.client_id_uri = p_client_id_uri
    );
  else
    v_client_matches := (
      v_client.id is not null
      and v_client.client_id_uri is null
      and v_rt.client_id = p_client_id
    );
  end if;

  if v_client_matches is not true then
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
          'clientId', coalesce(v_client.client_id_uri, v_rt.client_id::text),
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
          'clientId', coalesce(v_client.client_id_uri, v_rt.client_id::text),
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
       or pg_catalog.cardinality(p_requested_scopes) > pg_catalog.cardinality(v_allowed_scopes) then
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
      'clientId', coalesce(v_client.client_id_uri, v_rt.client_id::text),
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

drop function if exists private.revoke_oauth_token_in_tx(text, uuid);
drop function if exists private.revoke_oauth_token_in_tx(text, uuid, text);

create or replace function private.revoke_oauth_token_in_tx(
  p_token_hash text,
  p_client_id uuid,
  p_client_id_uri text default null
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
  v_client private.oauth_clients%rowtype;
  v_conn public.connections%rowtype;
  v_client_matches boolean := false;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or (p_client_id is null) = (p_client_id_uri is null)
     or (p_client_id_uri is not null and not private.is_valid_cimd_client_id_uri(p_client_id_uri)) then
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

  if v_family_id is null then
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
    into v_client
    from private.oauth_clients oc
   where oc.id = v_token_client_id
     for share;

  if p_client_id_uri is not null then
    v_client_matches := (
      v_client.id is not null
      and v_client.client_id_uri is not null
      and v_client.client_id_uri = p_client_id_uri
    );
  else
    v_client_matches := (
      v_client.id is not null
      and v_client.client_id_uri is null
      and v_token_client_id = p_client_id
    );
  end if;

  if v_client_matches is not true then
    return query select 'noop'::text, null::uuid;
    return;
  end if;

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
        'clientId', coalesce(v_client.client_id_uri, v_token_client_id::text),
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

grant create on schema private to nech_oauth_writer;

alter function private.is_valid_cimd_client_id_uri(text) owner to nech_oauth_writer;
alter function private.cimd_oauth_client_row_version(private.oauth_clients) owner to nech_oauth_writer;
alter function private.lookup_oauth_client(uuid) owner to nech_oauth_writer;
alter function private.lookup_oauth_client_by_uri(text) owner to nech_oauth_writer;
alter function private.upsert_cimd_oauth_client(text, text, text[], text[], text[], text[], text, text, text, text, text, text, text, timestamptz, timestamptz, integer, text, text) owner to nech_oauth_writer;
alter function private.touch_cimd_oauth_client_cache(text, text, text, text, timestamptz, timestamptz, integer, text, text) owner to nech_oauth_writer;
alter function private.lock_cimd_oauth_client_in_tx(text, boolean) owner to nech_oauth_writer;
alter function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[], text, jsonb) owner to nech_oauth_writer;
alter function private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text, text) owner to nech_oauth_writer;
alter function private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text, text) owner to nech_oauth_writer;
alter function private.revoke_oauth_token_in_tx(text, uuid, text) owner to nech_oauth_writer;

revoke create on schema private from nech_oauth_writer;

revoke all on function private.is_valid_cimd_client_id_uri(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.cimd_oauth_client_row_version(private.oauth_clients) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.lookup_oauth_client(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.lookup_oauth_client_by_uri(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.upsert_cimd_oauth_client(text, text, text[], text[], text[], text[], text, text, text, text, text, text, text, timestamptz, timestamptz, integer, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.touch_cimd_oauth_client_cache(text, text, text, text, timestamptz, timestamptz, integer, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.lock_cimd_oauth_client_in_tx(text, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[], text, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_oauth_token_in_tx(text, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;

grant execute on function private.lookup_oauth_client(uuid) to nech_runtime;
grant execute on function private.lookup_oauth_client_by_uri(text) to nech_runtime;
grant execute on function private.upsert_cimd_oauth_client(text, text, text[], text[], text[], text[], text, text, text, text, text, text, text, timestamptz, timestamptz, integer, text, text) to nech_runtime;
grant execute on function private.touch_cimd_oauth_client_cache(text, text, text, text, timestamptz, timestamptz, integer, text, text) to nech_runtime;
grant execute on function private.lock_cimd_oauth_client_in_tx(text, boolean) to nech_tenant;
grant execute on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[], text, jsonb) to nech_tenant;
grant execute on function private.exchange_oauth_code_in_tx(text, uuid, text, text, text, text, text, text, text) to nech_runtime;
grant execute on function private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text, text) to nech_runtime;
grant execute on function private.revoke_oauth_token_in_tx(text, uuid, text) to nech_runtime;

reset lock_timeout;
