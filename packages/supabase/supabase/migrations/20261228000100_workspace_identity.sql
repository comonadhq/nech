alter table public.workspaces
  add column if not exists created_slug text,
  add column if not exists created_name text;

update public.workspaces
   set created_slug = coalesce(created_slug, slug),
       created_name = coalesce(created_name, name)
 where creation_idempotency_key is not null
   and (created_slug is null or created_name is null);

create or replace function private.workspace_blocked_terms(p_category text)
returns text[]
language sql
immutable
security invoker
set search_path = ''
as $$
  select case p_category
    when 'system_route' then array['about', 'account', 'accounts', 'activity', 'adapters', 'admin', 'administrator', 'agents', 'api', 'app', 'approvals', 'artefacts', 'artifacts', 'assets', 'auth', 'billing', 'blog', 'callback', 'cdn', 'channel', 'channels', 'cli', 'connect', 'connections', 'contact', 'contacts', 'create', 'dashboard', 'delete', 'desktop', 'dev', 'dm', 'dms', 'dns', 'docs', 'download', 'edit', 'email', 'explore', 'favicon', 'files', 'ftp', 'governance', 'graphql', 'guest', 'handoffs', 'health', 'help', 'home', 'imap', 'inbox', 'internal', 'invite', 'invites', 'join', 'knowledge', 'legal', 'localhost', 'login', 'logout', 'mail', 'mcp', 'me', 'memory', 'messages', 'mobile', 'new', 'ns1', 'ns2', 'null', 'oauth', 'onboarding', 'openapi', 'org', 'orgs', 'pricing', 'privacy', 'private', 'profile', 'public', 'ready', 'register', 'requests', 'robots', 'root', 'scanner', 'sdk', 'search', 'security', 'settings', 'signin', 'signout', 'signup', 'sitemap', 'smtp', 'staging', 'static', 'status', 'support', 'sys', 'system', 'teams', 'terms', 'trpc', 'undefined', 'user', 'users', 'v1', 'v2', 'web', 'webhook', 'webhooks', 'well-known', 'workspace', 'workspaces', 'www']::text[]
    when 'nech_impersonation' then array['comonad', 'comonadhq', 'comonadlimited', 'nech', 'nechadmin', 'nechai', 'nechapp', 'nechbot', 'nechcloud', 'nechdev', 'nechhelp', 'nechhq', 'nechinc', 'nechlimited', 'nechltd', 'nechofficial', 'nechops', 'nechsecurity', 'nechstaff', 'nechsupport', 'nechteam', 'official', 'officialnech', 'staff', 'supportteam']::text[]
    when 'curated_brand' then array['airbnb', 'alibaba', 'amazon', 'anthropic', 'apple', 'atlassian', 'aws', 'azure', 'binance', 'chatgpt', 'claude', 'cloudflare', 'coinbase', 'cursor', 'deepseek', 'discord', 'dropbox', 'facebook', 'figma', 'gemini', 'github', 'gitlab', 'google', 'grok', 'instagram', 'jira', 'linear', 'linkedin', 'mastercard', 'meta', 'microsoft', 'mistral', 'netflix', 'notion', 'nvidia', 'openai', 'oracle', 'paypal', 'perplexity', 'reddit', 'salesforce', 'shopify', 'signal', 'slack', 'snapchat', 'spotify', 'stripe', 'supabase', 'telegram', 'tiktok', 'twilio', 'twitter', 'uber', 'vercel', 'visa', 'whatsapp', 'youtube', 'zoom']::text[]
    when 'profanity' then array['arsehole', 'asshole', 'bastard', 'bitch', 'bitches', 'blowjob', 'bullshit', 'chink', 'clit', 'cock', 'cocksucker', 'coon', 'cunt', 'cunts', 'dickhead', 'dipshit', 'dyke', 'fag', 'faggot', 'faggots', 'fuck', 'fucked', 'fucker', 'fuckers', 'fucking', 'fucks', 'goddamn', 'handjob', 'jackass', 'jizz', 'kike', 'motherfucker', 'motherfucking', 'nazi', 'nazis', 'nigga', 'nigger', 'niggers', 'penis', 'piss', 'porn', 'porno', 'prick', 'pussy', 'rape', 'rapist', 'retard', 'retarded', 'shit', 'shithead', 'shits', 'shitty', 'slut', 'sluts', 'spic', 'twat', 'vagina', 'wanker', 'wetback', 'whore', 'whores']::text[]
    else array[]::text[]
  end
$$;

create or replace function private.fold_workspace_text(p_value text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.lower(
        pg_catalog.regexp_replace(
          normalize(
            pg_catalog.replace(
              pg_catalog.replace(
                pg_catalog.replace(
                  pg_catalog.replace(
                    pg_catalog.replace(
                      pg_catalog.replace(
                        pg_catalog.replace(
                          pg_catalog.replace(
                            pg_catalog.replace(
                              pg_catalog.replace(
                                pg_catalog.replace(
                                  pg_catalog.replace(
                                    pg_catalog.replace(
                                      pg_catalog.replace(
                                        coalesce(p_value, ''),
                                        U&'\00DF', 'ss'
                                      ),
                                      U&'\1E9E', 'ss'
                                    ),
                                    U&'\00F8', 'o'
                                  ),
                                  U&'\00D8', 'o'
                                ),
                                U&'\0142', 'l'
                              ),
                              U&'\0141', 'l'
                            ),
                            U&'\0131', 'i'
                          ),
                          U&'\0130', 'i'
                        ),
                        U&'\00E6', 'ae'
                      ),
                      U&'\00C6', 'ae'
                    ),
                    U&'\0153', 'oe'
                  ),
                  U&'\0152', 'oe'
                ),
                U&'\0111', 'd'
              ),
              U&'\0110', 'd'
            ),
            NFKD
          ),
          U&'[\0300-\036F]+',
          '',
          'g'
        )
      ),
      '[^a-z0-9]+',
      ' ',
      'g'
    )
  )
$$;

create or replace function private.has_disallowed_workspace_name_chars(p_value text)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select coalesce(p_value, '') ~ U&'[\0001-\001F\007F-\009F\200B\200C\200E\200F\202A-\202E\2066-\2069\FEFF]'
$$;

create or replace function private.has_visible_workspace_name_char(p_value text)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_catalog.regexp_replace(
    coalesce(p_value, ''),
    U&'[[:space:]\00A0\1680\2000-\200A\200D\2028\2029\202F\205F\3000\FE0E\FE0F]+',
    '',
    'g'
  ) <> ''
$$;

create or replace function private.trim_workspace_name(p_value text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_catalog.btrim(
    coalesce(p_value, ''),
    U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'
  )
$$;

create or replace function private.is_profane_workspace_tokens(
  p_tokens text[],
  p_compact text
)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select
    p_tokens && private.workspace_blocked_terms('profanity')
    or (
      coalesce(pg_catalog.array_length(p_tokens, 1), 0) > 1
      and coalesce(
        (select pg_catalog.bool_and(pg_catalog.char_length(t) = 1) from pg_catalog.unnest(p_tokens) as t),
        false
      )
      and p_compact = any(private.workspace_blocked_terms('profanity'))
    )
$$;

create or replace function private.workspace_naming_rejection(p_slug text, p_name text)
returns text
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  v_slug text;
  v_compact_slug text;
  v_name text;
  v_folded text;
  v_compact_name text;
begin
  if p_slug is not null then
    if private.has_disallowed_workspace_name_chars(p_slug)
       or pg_catalog.char_length(p_slug) > 63 then
      return 'slug_format';
    end if;
    v_slug := pg_catalog.lower(pg_catalog.btrim(p_slug, ' '));
    if pg_catalog.char_length(v_slug) < 2
       or pg_catalog.char_length(v_slug) > 63
       or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      return 'slug_format';
    end if;
    if v_slug = any(private.workspace_blocked_terms('system_route')) then
      return 'slug_blocked';
    end if;
    v_compact_slug := pg_catalog.replace(v_slug, '-', '');
    if v_compact_slug = any(private.workspace_blocked_terms('nech_impersonation'))
       or v_compact_slug = any(private.workspace_blocked_terms('curated_brand'))
       or private.is_profane_workspace_tokens(pg_catalog.string_to_array(v_slug, '-'), v_compact_slug) then
      return 'slug_blocked';
    end if;
  end if;

  if p_name is not null then
    if private.has_disallowed_workspace_name_chars(p_name)
       or pg_catalog.char_length(p_name) > 120 then
      return 'name_format';
    end if;
    v_name := private.trim_workspace_name(p_name);
    if pg_catalog.char_length(v_name) < 1
       or pg_catalog.char_length(v_name) > 120
       or not private.has_visible_workspace_name_char(v_name) then
      return 'name_format';
    end if;
    v_folded := private.fold_workspace_text(v_name);
    if v_folded <> '' then
      v_compact_name := pg_catalog.replace(v_folded, ' ', '');
      if v_compact_name = any(private.workspace_blocked_terms('nech_impersonation'))
         or v_compact_name = any(private.workspace_blocked_terms('curated_brand'))
         or private.is_profane_workspace_tokens(pg_catalog.string_to_array(v_folded, ' '), v_compact_name) then
        return 'name_blocked';
      end if;
    end if;
  end if;

  return null;
end;
$$;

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
  v_constraint text;
begin
  if p_user_id is null or p_slug is null or p_name is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  v_slug := pg_catalog.lower(pg_catalog.btrim(p_slug, ' '));
  v_name := private.trim_workspace_name(p_name);
  v_display_name := pg_catalog.btrim(coalesce(p_display_name, ''));
  v_key := nullif(pg_catalog.btrim(coalesce(p_idempotency_key, '')), '');

  if pg_catalog.char_length(v_display_name) < 1
     or pg_catalog.char_length(v_display_name) > 120 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('create_ws:' || p_user_id::text));

  if v_key is not null then
    select w.id, w.slug, w.name, w.created_slug, w.created_name
      into v_existing_ws
      from public.workspaces w
     where w.created_by_user_id = p_user_id
       and w.creation_idempotency_key = v_key
     limit 1;

    if found then
      if coalesce(v_existing_ws.created_slug, v_existing_ws.slug) <> v_slug
         or coalesce(v_existing_ws.created_name, v_existing_ws.name) <> v_name then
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

  if private.workspace_naming_rejection(p_slug, p_name) is not null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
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
    insert into public.workspaces (
      slug,
      name,
      created_by_user_id,
      creation_idempotency_key,
      created_slug,
      created_name
    )
    values (v_slug, v_name, p_user_id, v_key, v_slug, v_name)
    returning id into v_ws_id;
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'workspaces_slug_key' then
        return query select 'slug_taken'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
        return;
      end if;
      raise;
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

create or replace function private.rename_workspace_in_tx(
  p_slug text,
  p_name text
)
returns table (
  outcome text,
  workspace_id uuid,
  workspace_slug text,
  workspace_name text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_w public.workspaces%rowtype;
  v_next_slug text;
  v_next_name text;
  v_slug_changed boolean;
  v_name_changed boolean;
  v_changed_fields text[];
  v_constraint text;
begin
  if v_ws is null or v_actor is null then
    return query select 'forbidden'::text, null::uuid, null::text, null::text;
    return;
  end if;

  if p_slug is null and p_name is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text;
    return;
  end if;

  select *
    into v_w
    from public.workspaces w
   where w.id = v_ws
   for update;

  if not found then
    return query select 'forbidden'::text, null::uuid, null::text, null::text;
    return;
  end if;

  perform 1
     from public.participants p
    where p.workspace_id = v_ws
      and p.id = v_actor
    for share;

  if not private.is_workspace_owner() then
    return query select 'forbidden'::text, null::uuid, null::text, null::text;
    return;
  end if;

  perform private.assert_workspace_writable(v_ws);

  if p_slug is not null then
    if private.has_disallowed_workspace_name_chars(p_slug)
       or pg_catalog.char_length(p_slug) > 63 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text;
      return;
    end if;
    v_next_slug := pg_catalog.lower(pg_catalog.btrim(p_slug, ' '));
    if v_next_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text;
      return;
    end if;
  else
    v_next_slug := v_w.slug;
  end if;

  if p_name is not null then
    if private.has_disallowed_workspace_name_chars(p_name)
       or pg_catalog.char_length(p_name) > 120 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text;
      return;
    end if;
    v_next_name := private.trim_workspace_name(p_name);
    if pg_catalog.char_length(v_next_name) < 1
       or pg_catalog.char_length(v_next_name) > 120
       or not private.has_visible_workspace_name_char(v_next_name) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text;
      return;
    end if;
  else
    v_next_name := v_w.name;
  end if;

  v_slug_changed := v_next_slug is distinct from v_w.slug;
  v_name_changed := v_next_name is distinct from v_w.name;

  if not v_slug_changed and not v_name_changed then
    return query select 'unchanged'::text, v_w.id, v_w.slug, v_w.name;
    return;
  end if;

  if v_slug_changed and private.workspace_naming_rejection(v_next_slug, null) is not null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text;
    return;
  end if;

  if v_name_changed and private.workspace_naming_rejection(null, v_next_name) is not null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text;
    return;
  end if;

  begin
    update public.workspaces w
       set slug = v_next_slug,
           name = v_next_name
     where w.id = v_ws;
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'workspaces_slug_key' then
        return query select 'slug_taken'::text, null::uuid, null::text, null::text;
        return;
      end if;
      raise;
  end;

  v_changed_fields := array_remove(
    array[
      case when v_slug_changed then 'slug' else null end,
      case when v_name_changed then 'name' else null end
    ],
    null
  );

  perform private.record_bootstrap_audit(
    v_ws,
    v_actor,
    'workspace.updated',
    'workspace',
    v_ws,
    pg_catalog.jsonb_build_object(
      'previous_slug', v_w.slug,
      'slug', v_next_slug,
      'changed_fields', pg_catalog.to_jsonb(v_changed_fields)
    )
  );

  return query select 'renamed'::text, v_ws, v_next_slug, v_next_name;
end;
$$;

drop policy if exists workspaces_update_bootstrap_writer on public.workspaces;
create policy workspaces_update_bootstrap_writer on public.workspaces
  for update to nech_bootstrap_writer
  using (id = private.current_workspace_id())
  with check (id = private.current_workspace_id());

grant update (slug, name) on table public.workspaces to nech_bootstrap_writer;

grant execute on function private.read_uuid_claim(text) to nech_bootstrap_writer;
grant execute on function private.current_workspace_id() to nech_bootstrap_writer;
grant execute on function private.current_participant_id() to nech_bootstrap_writer;
grant execute on function private.is_workspace_owner() to nech_bootstrap_writer;
grant execute on function private.assert_workspace_writable(uuid) to nech_bootstrap_writer;

grant create on schema private to nech_bootstrap_writer;

alter function private.workspace_blocked_terms(text) owner to nech_bootstrap_writer;
alter function private.fold_workspace_text(text) owner to nech_bootstrap_writer;
alter function private.has_disallowed_workspace_name_chars(text) owner to nech_bootstrap_writer;
alter function private.has_visible_workspace_name_char(text) owner to nech_bootstrap_writer;
alter function private.trim_workspace_name(text) owner to nech_bootstrap_writer;
alter function private.is_profane_workspace_tokens(text[], text) owner to nech_bootstrap_writer;
alter function private.workspace_naming_rejection(text, text) owner to nech_bootstrap_writer;
alter function private.create_workspace_for_human(uuid, text, text, text, text, integer) owner to nech_bootstrap_writer;
alter function private.rename_workspace_in_tx(text, text) owner to nech_bootstrap_writer;

revoke create on schema private from nech_bootstrap_writer;

revoke all on function private.workspace_blocked_terms(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.fold_workspace_text(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.has_disallowed_workspace_name_chars(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.has_visible_workspace_name_char(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.trim_workspace_name(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.is_profane_workspace_tokens(text[], text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.workspace_naming_rejection(text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.create_workspace_for_human(uuid, text, text, text, text, integer) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.rename_workspace_in_tx(text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;

grant execute on function private.create_workspace_for_human(uuid, text, text, text, text, integer) to nech_runtime;
grant execute on function private.rename_workspace_in_tx(text, text) to nech_tenant;
