set lock_timeout = '5s';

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
    if v_target.kind = 'agent'
       and v_target.owner_participant_id is distinct from v_caller_id then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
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

reset lock_timeout;
