set lock_timeout = '5s';

create or replace function private.may_act_as_participant(
  p_caller_id uuid,
  p_caller_role text,
  p_target_kind text,
  p_target_owner_id uuid
)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
    when p_target_kind = 'agent' then coalesce(p_target_owner_id = p_caller_id, false)
    when p_target_kind in ('service', 'external_contact') then coalesce(p_caller_role in ('owner', 'admin'), false)
    else false
  end
$$;

revoke all on function private.may_act_as_participant(uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function private.may_act_as_participant(uuid, text, text, uuid) to nech_connection_writer, nech_oauth_writer, nech_delivery_writer, nech_tenant;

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

  if not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id) then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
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
  owner_participant_id uuid,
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_is_admin boolean := false;
  v_contact_id uuid;
  v_target_participant public.participants%rowtype;
  v_target_found boolean := false;
  v_created_conn public.connections%rowtype;
  v_trimmed_name text := case when p_display_name is null then null else pg_catalog.btrim(p_display_name) end;
  v_trimmed_provider text := case when p_provider is null then null else pg_catalog.lower(pg_catalog.btrim(p_provider)) end;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_delivery_payload_mode is null or p_delivery_payload_mode not in ('full', 'pointer')
     or p_transport is null
     or p_transport not in ('mcp', 'webhook', 'rest', 'a2a')
     or v_trimmed_provider is null
     or v_trimmed_provider !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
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
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is not null
     and (p_display_name is not null or p_participant_kind is not null) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is null then
    if v_trimmed_name is null
       or pg_catalog.char_length(v_trimmed_name) < 1
       or pg_catalog.char_length(v_trimmed_name) > 120
       or p_participant_kind is null
       or p_participant_kind not in ('agent', 'service') then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_caller
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null
       for share;
    v_caller_found := found;

    if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    v_is_admin := v_caller.role in ('owner', 'admin');
    if not v_is_admin and p_participant_kind <> 'agent' then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    insert into public.participants (
      workspace_id,
      kind,
      role,
      user_id,
      display_name,
      owner_participant_id
    ) values (
      v_workspace_id,
      p_participant_kind,
      'member',
      null,
      v_trimmed_name,
      v_caller_id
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

    select *
      into v_caller
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null;
    v_caller_found := found;

    if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    v_is_admin := v_caller.role in ('owner', 'admin');
    if not v_is_admin and v_contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_target_participant
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_participant_id;
    v_target_found := found;

    if not v_target_found then
      return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    if not v_is_admin then
      if v_target_participant.revoked_at is not null then
        return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
    else
      if v_target_participant.revoked_at is not null then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_target_participant.kind not in ('agent', 'service')
         and not (v_target_participant.kind = 'external_contact' and v_contact_id is not null) then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_contact_id is not null and p_destination_url is null then
        return query select 'destination_required'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_contact_id is not null and exists (
        select 1 from public.connections c where c.workspace_id = v_workspace_id
          and c.contact_id = v_contact_id and c.status = 'active'
      ) then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
    end if;

    if not private.may_act_as_participant(v_caller_id, v_caller.role, v_target_participant.kind, v_target_participant.owner_participant_id) then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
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
      'ownerParticipantId', v_target_participant.owner_participant_id,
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
      v_target_participant.owner_participant_id,
      v_created_conn.transport,
      v_created_conn.provider,
      v_created_conn.status,
      v_created_conn.destination_url,
      v_created_conn.created_at;
end;
$$;

create or replace function private.issue_credential_in_tx(
  p_connection_id uuid,
  p_token_hash text,
  p_token_hint text,
  p_scopes text[],
  p_expires_at timestamptz
)
returns table (
  outcome text,
  credential_id uuid,
  connection_id uuid,
  participant_id uuid,
  token_prefix text,
  token_hint text,
  scopes text[],
  expires_at timestamptz,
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
  v_conn public.connections%rowtype;
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_inserted private.credentials%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_connection_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_token_hint is null
     or p_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > pg_catalog.cardinality(v_allowed_scopes)
     or (p_expires_at is not null and p_expires_at <= pg_catalog.clock_timestamp()) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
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
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if not v_target_found
     or not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id)
     or (v_caller.role = 'member' and (v_target.revoked_at is not null or v_conn.contact_id is not null)) then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or not v_target_found
     or v_target.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  if p_expires_at is not null and p_expires_at <= v_now then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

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
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_conn.participant_id,
    v_conn.id,
    null,
    'machine',
    'bearer',
    'nech_pat_',
    p_token_hash,
    p_token_hint,
    v_clean_scopes,
    p_expires_at,
    v_caller_id,
    v_now,
    v_now
  )
  returning * into v_inserted;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'credential.issued',
    'credential',
    v_inserted.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_conn.id,
      'participantId', v_target.id,
      'ownerParticipantId', v_target.owner_participant_id,
      'scopes', v_clean_scopes,
      'tokenHint', p_token_hint
    )
  );

  return query
    select
      'ok'::text,
      v_inserted.id,
      v_inserted.connection_id,
      v_inserted.participant_id,
      v_inserted.token_prefix,
      v_inserted.token_hint,
      v_inserted.scopes,
      v_inserted.expires_at,
      v_inserted.created_at;
end;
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_has_successor boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_pred_id uuid;
  v_pred_revoked boolean := false;
  v_new_expires_at timestamptz;
  v_old_expires_at timestamptz;
  v_old_revoked_at timestamptz;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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

  if v_old.id is not null and v_old.connection_id is not null then
    select *
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.connection_id
       for share;
  end if;

  if v_old.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_old.participant_id])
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
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.id is null then
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_old.participant_id;
  v_target_found := found;

  if not v_target_found
     or not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id) then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    if v_old.principal_kind <> 'machine'
       or v_old.usage <> 'bearer'
       or v_old.contact_id is not null
       or v_old.connection_id is null
       or v_conn.id is null
       or v_conn.contact_id is not null
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
  end if;

  if v_old.principal_kind <> 'machine'
     or v_old.usage <> 'bearer'
     or v_old.token_prefix = 'nech_mcp_'
     or v_old.connection_id is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_conn.id is null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or not v_target_found
     or v_target.revoked_at is not null then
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

  if v_old.scopes is null
     or pg_catalog.cardinality(v_old.scopes) < 1
     or pg_catalog.cardinality(v_old.scopes) > pg_catalog.cardinality(v_allowed_scopes) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array v_old.scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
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
      'participantId', v_target.id,
      'ownerParticipantId', v_target.owner_participant_id,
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
  v_updated public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if not v_target_found
     or not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id)
     or (v_caller.role = 'member' and (v_target.revoked_at is not null or v_conn.contact_id is not null)) then
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.status <> 'active' or v_conn.revoked_at is not null then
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

create or replace function private.set_connection_payload_mode_in_tx(
  p_connection_id uuid,
  p_mode text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null
     or p_connection_id is null
     or p_mode is null
     or p_mode not in ('full', 'pointer') then
    return query select 'forbidden'::text;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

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
    return query select 'forbidden'::text;
    return;
  end if;

  if v_conn.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if not v_target_found
     or not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id)
     or (v_caller.role = 'member' and (v_target.revoked_at is not null or v_conn.contact_id is not null)) then
    return query select 'forbidden'::text;
    return;
  end if;

  if v_conn.status <> 'active' or v_conn.revoked_at is not null then
    return query select 'not_found'::text;
    return;
  end if;

  if v_conn.contact_id is not null then
    return query select 'contact_webhook_pointer_only'::text;
    return;
  end if;

  update public.connections c
     set delivery_payload_mode = p_mode
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.destination_updated',
    'connection',
    p_connection_id,
    pg_catalog.jsonb_build_object('deliveryPayloadMode', p_mode)
  );

  return query select 'updated'::text;
end;
$$;

create or replace function private.set_connection_secret_in_tx(
  p_connection_id uuid,
  p_purpose text,
  p_secret_id uuid,
  p_key_id text,
  p_iv bytea,
  p_ciphertext bytea,
  p_auth_tag bytea,
  p_overlap_seconds integer,
  p_binding_token_hash text
)
returns table (
  outcome text,
  secret_id uuid,
  connection_id uuid,
  purpose text,
  version integer,
  key_id text,
  previous_secret_id uuid,
  previous_not_after timestamptz,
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
  v_conn public.connections%rowtype;
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_binding_cred_id uuid := null;
  v_next_version integer;
  v_current_secret private.connection_secrets%rowtype;
  v_prev_not_after timestamptz := null;
  v_prev_id uuid := null;
  v_inserted private.connection_secrets%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_connection_id is null
     or p_purpose is null
     or p_purpose not in ('inbound_verify', 'outbound_sign')
     or p_secret_id is null
     or p_key_id is null
     or p_key_id !~ '^[a-z0-9][a-z0-9_-]{0,31}$'
     or p_iv is null
     or pg_catalog.octet_length(p_iv) <> 12
     or p_ciphertext is null
     or pg_catalog.octet_length(p_ciphertext) < 16
     or pg_catalog.octet_length(p_ciphertext) > 512
     or p_auth_tag is null
     or pg_catalog.octet_length(p_auth_tag) <> 16
     or p_overlap_seconds is null
     or p_overlap_seconds < 0
     or p_overlap_seconds > 604800 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_purpose = 'inbound_verify'
     and (p_binding_token_hash is null or p_binding_token_hash !~ '^[0-9a-f]{64}$') then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_purpose = 'outbound_sign' and p_binding_token_hash is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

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
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if not v_target_found
     or not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id)
     or (v_caller.role = 'member' and (v_target.revoked_at is not null or v_conn.contact_id is not null)) then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or not v_target_found
     or v_target.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_purpose = 'inbound_verify' then
    select c.id
      into v_binding_cred_id
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.connection_id = v_conn.id
       and c.usage = 'webhook_binding'
       and c.revoked_at is null
       and (c.expires_at is null or c.expires_at > v_now)
     order by c.created_at desc, c.id asc
     limit 1;

    if v_binding_cred_id is null then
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
        created_at,
        updated_at
      ) values (
        v_workspace_id,
        v_conn.participant_id,
        v_conn.id,
        null,
        'machine',
        'webhook_binding',
        null,
        p_binding_token_hash,
        null,
        array['messages:send']::text[],
        null,
        v_caller_id,
        v_now,
        v_now
      )
      returning id into v_binding_cred_id;
    end if;
  end if;

  perform 1
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose
   order by s.id asc
     for no key update;

  select coalesce(max(s.version), 0) + 1
    into v_next_version
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose;

  update private.connection_secrets s
     set revoked_at = v_now
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose
     and s.not_after is not null
     and s.revoked_at is null;

  select *
    into v_current_secret
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose
     and s.not_after is null
     and s.revoked_at is null;

  if v_current_secret.id is not null then
    v_prev_id := v_current_secret.id;
    if p_overlap_seconds = 0 then
      update private.connection_secrets s
         set revoked_at = v_now
       where s.workspace_id = v_workspace_id
         and s.id = v_current_secret.id;
    else
      v_prev_not_after := v_now + pg_catalog.make_interval(secs => p_overlap_seconds);
      update private.connection_secrets s
         set not_after = v_prev_not_after
       where s.workspace_id = v_workspace_id
         and s.id = v_current_secret.id;
    end if;
  end if;

  insert into private.connection_secrets (
    id,
    workspace_id,
    connection_id,
    credential_id,
    purpose,
    version,
    key_id,
    iv,
    ciphertext,
    auth_tag,
    not_after,
    revoked_at,
    created_by_participant_id,
    created_at,
    updated_at
  ) values (
    p_secret_id,
    v_workspace_id,
    v_conn.id,
    case when p_purpose = 'inbound_verify' then v_binding_cred_id else null end,
    p_purpose,
    v_next_version,
    p_key_id,
    p_iv,
    p_ciphertext,
    p_auth_tag,
    null,
    null,
    v_caller_id,
    v_now,
    v_now
  )
  returning * into v_inserted;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection_secret.set',
    'connection_secret',
    v_inserted.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_conn.id,
      'purpose', p_purpose,
      'version', v_inserted.version,
      'keyId', p_key_id,
      'overlapSeconds', p_overlap_seconds
    )
  );

  return query
    select
      'ok'::text,
      v_inserted.id,
      v_inserted.connection_id,
      v_inserted.purpose,
      v_inserted.version,
      v_inserted.key_id,
      v_prev_id,
      v_prev_not_after,
      v_inserted.created_at;
end;
$$;

create or replace function private.update_connection_provider_in_tx(
  p_connection_id uuid,
  p_provider text
)
returns table (
  outcome text,
  connection_id uuid,
  provider text,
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
  v_updated public.connections%rowtype;
  v_trimmed_provider text;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_connection_id is null or p_provider is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  v_trimmed_provider := pg_catalog.lower(pg_catalog.btrim(p_provider));
  if v_trimmed_provider !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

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
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if not v_target_found
     or not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id)
     or (v_caller.role = 'member' and (v_target.revoked_at is not null or v_conn.contact_id is not null)) then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if not v_target_found
     or v_target.revoked_at is not null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.contact_id is not null then
    return query select 'contact_webhook_managed_by_contact'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.provider = v_trimmed_provider then
    return query select 'ok'::text, v_conn.id, v_conn.provider, v_conn.destination_url, v_conn.updated_at;
    return;
  end if;

  if (v_conn.provider in ('chatgpt', 'grok') or v_trimmed_provider in ('chatgpt', 'grok'))
     and exists (
       select 1
         from private.connection_secrets s
        where s.workspace_id = v_workspace_id
          and s.connection_id = v_conn.id
          and s.purpose = 'inbound_verify'
          and s.revoked_at is null
          and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
     ) then
    return query select 'provider_locked_by_inbound_secret'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  update public.connections c
     set provider = v_trimmed_provider
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
  returning * into v_updated;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.provider_updated',
    'connection',
    v_updated.id,
    pg_catalog.jsonb_build_object(
      'previousProvider', v_conn.provider,
      'provider', v_updated.provider
    )
  );

  return query select 'ok'::text, v_updated.id, v_updated.provider, v_updated.destination_url, v_updated.updated_at;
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
  v_caller_role text;
  v_is_admin boolean := false;
  v_del public.deliveries%rowtype;
  v_outbox public.outbox_events%rowtype;
  v_conn record;
  v_conn_found boolean := false;
  v_target_kind text;
  v_target_owner_id uuid;
  v_target_revoked_at timestamptz;
  v_target_found boolean := false;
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
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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

  if p_delivery_id is not null then
    select *
      into v_del
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.id = p_delivery_id;

    if not found then
      select p.role
        into v_caller_role
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_caller_id
         and p.kind = 'human'
         and p.revoked_at is null
       for share;
      if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
        return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
        return;
      end if;
      return query select 'not_found'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    select c.id, c.participant_id, c.status, c.revoked_at, c.destination_url, c.contact_id
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = v_del.connection_id
     for share;
    v_conn_found := found;

    if v_conn_found then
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

    select p.role
      into v_caller_role
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null;

    if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    v_is_admin := v_caller_role in ('owner', 'admin');

    if v_conn_found then
      select p.kind, p.owner_participant_id, p.revoked_at
        into v_target_kind, v_target_owner_id, v_target_revoked_at
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_conn.participant_id;
      v_target_found := found;
    end if;

    if v_target_found
       and not private.may_act_as_participant(v_caller_id, v_caller_role, v_target_kind, v_target_owner_id) then
      return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    if not v_is_admin then
      if not v_conn_found
         or v_conn.contact_id is not null
         or not v_target_found
         or v_target_revoked_at is not null then
        return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
        return;
      end if;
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
     and c.id = p_connection_id
   for share;
  v_conn_found := found;

  if v_conn_found then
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

  select p.role
    into v_caller_role
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;

  if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  v_is_admin := v_caller_role in ('owner', 'admin');

  if v_conn_found then
    select p.kind, p.owner_participant_id, p.revoked_at
      into v_target_kind, v_target_owner_id, v_target_revoked_at
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
  end if;

  if v_target_found
     and not private.may_act_as_participant(v_caller_id, v_caller_role, v_target_kind, v_target_owner_id) then
    return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  if not v_is_admin then
    if not v_conn_found
       or v_conn.contact_id is not null
       or not v_target_found
       or v_target_revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;
  elsif not v_conn_found then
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
      oe.conversation_id,
      oe.message_id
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
            v_workspace_id, oe.conversation_id, cm.participant_id, oe.message_id))
       )
  ) into v_has_more;

  return query select 'ok'::text, p_connection_id, v_redriven_items, v_skipped, v_has_more;
end;
$$;

reset lock_timeout;
