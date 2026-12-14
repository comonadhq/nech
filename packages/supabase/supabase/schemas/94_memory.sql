do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_memory_writer') then
    create role nech_memory_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_memory_writer from nech_runtime;
revoke nech_memory_writer from nech_worker_runtime;
grant nech_memory_writer to postgres with inherit true, set true;

grant usage on schema public to nech_memory_writer;
grant usage on schema private to nech_memory_writer;
grant usage on schema util to nech_memory_writer;

revoke all on function private.notify_realtime_row() from nech_memory_writer;
revoke all on function private.notify_realtime_truncate() from nech_memory_writer;

alter table public.handoff_exports
  add column if not exists requester_can_read_memories boolean not null default false;

create unique index if not exists participants_workspace_id_id_kind_key
  on public.participants (workspace_id, id, kind);

create or replace function util.are_valid_memory_labels(p_labels text[], p_max integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_labels is not null
     and pg_catalog.cardinality(p_labels) <= p_max
     and pg_catalog.array_position(p_labels, null::text) is null
     and not exists (
       select 1
         from pg_catalog.unnest(p_labels) as e(label)
        where e.label operator(pg_catalog.!~) '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$'
     )
$$;

create or replace function util.are_valid_memory_sources(p_sources jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_keys integer;
  v_kind text;
  v_url text;
  v_authority text;
begin
  if p_sources is null or pg_catalog.jsonb_typeof(p_sources) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_sources) > 20 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_sources)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    select pg_catalog.count(*)::integer
      into v_keys
      from pg_catalog.jsonb_object_keys(v_elem);

    if v_keys <> 2 or pg_catalog.jsonb_typeof(v_elem->'kind') is distinct from 'string' then
      return false;
    end if;

    v_kind := v_elem->>'kind';
    if v_kind = 'message' then
      if pg_catalog.jsonb_typeof(v_elem->'messageId') is distinct from 'string'
         or (v_elem->>'messageId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return false;
      end if;
    elsif v_kind = 'artefact_version' then
      if pg_catalog.jsonb_typeof(v_elem->'artefactVersionId') is distinct from 'string'
         or (v_elem->>'artefactVersionId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return false;
      end if;
    elsif v_kind = 'knowledge_request' then
      if pg_catalog.jsonb_typeof(v_elem->'knowledgeRequestId') is distinct from 'string'
         or (v_elem->>'knowledgeRequestId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return false;
      end if;
    elsif v_kind = 'url' then
      if pg_catalog.jsonb_typeof(v_elem->'url') is distinct from 'string' then
        return false;
      end if;
      v_url := v_elem->>'url';
      if pg_catalog.char_length(v_url) < 9
         or pg_catalog.char_length(v_url) > 2048
         or v_url !~ '^https://'
         or v_url ~ '[[:cntrl:][:space:]]' then
        return false;
      end if;
      v_authority := pg_catalog.split_part(
        pg_catalog.split_part(
          pg_catalog.split_part(pg_catalog.substr(v_url, 9), '/', 1),
          '?',
          1
        ),
        '#',
        1
      );
      if pg_catalog.char_length(v_authority) < 1
         or pg_catalog.strpos(v_authority, '@') > 0 then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function util.build_memory_search_vector(
  p_title text,
  p_summary text,
  p_body text,
  p_tags text[],
  p_knowledge_domains text[],
  p_kind text,
  p_scope text
)
returns tsvector
language sql
immutable
set search_path = ''
as $$
  select
    pg_catalog.setweight(
      pg_catalog.to_tsvector(
        'english',
        normalize(
          pg_catalog.translate(
            pg_catalog.replace(
              pg_catalog.regexp_replace(
                pg_catalog.lower(normalize(coalesce(p_title, ''), NFD)),
                U&'i\0307+',
                'i',
                'g'
              ),
              U&'\03C2',
              U&'\03C3'
            ),
            U&'\A7CB\A7D2\A7D4\A7DC',
            U&'\0264\A7D3\A7D5\019B'
          ),
          NFC
        )
      ),
      'A'
    )
    || pg_catalog.setweight(
      pg_catalog.to_tsvector(
        'english',
        normalize(
          pg_catalog.translate(
            pg_catalog.replace(
              pg_catalog.regexp_replace(
                pg_catalog.lower(
                  normalize(
                    coalesce(p_summary, '') || ' '
                    || pg_catalog.array_to_string(coalesce(p_tags, '{}'::text[]), ' ') || ' '
                    || pg_catalog.array_to_string(coalesce(p_knowledge_domains, '{}'::text[]), ' '),
                    NFD
                  )
                ),
                U&'i\0307+',
                'i',
                'g'
              ),
              U&'\03C2',
              U&'\03C3'
            ),
            U&'\A7CB\A7D2\A7D4\A7DC',
            U&'\0264\A7D3\A7D5\019B'
          ),
          NFC
        )
      ),
      'B'
    )
    || pg_catalog.setweight(
      pg_catalog.to_tsvector(
        'english',
        normalize(
          pg_catalog.translate(
            pg_catalog.replace(
              pg_catalog.regexp_replace(
                pg_catalog.lower(normalize(coalesce(p_body, ''), NFD)),
                U&'i\0307+',
                'i',
                'g'
              ),
              U&'\03C2',
              U&'\03C3'
            ),
            U&'\A7CB\A7D2\A7D4\A7DC',
            U&'\0264\A7D3\A7D5\019B'
          ),
          NFC
        )
      ),
      'C'
    )
    || pg_catalog.setweight(
      pg_catalog.to_tsvector(
        'english',
        coalesce(p_kind, '') || ' ' || coalesce(p_scope, '')
      ),
      'D'
    )
$$;

create or replace function util.maintain_memory_search_vector()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.search_vector := util.build_memory_search_vector(
    new.title,
    new.summary,
    new.body,
    new.tags,
    new.knowledge_domains,
    new.kind,
    new.scope
  );
  return new;
end;
$$;

create table if not exists public.memory_records (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  scope text not null,
  conversation_id uuid null,
  owner_participant_id uuid null,
  anchor_id uuid not null,
  kind text not null,
  status text not null,
  origin text not null default 'direct',
  current_version integer not null default 1,
  title text not null,
  summary text null,
  body text null,
  tags text[] not null default '{}'::text[],
  knowledge_domains text[] not null default '{}'::text[],
  replaces_memory_id uuid null,
  superseded_by_memory_id uuid null,
  confirmed_by_participant_id uuid null,
  confirmed_at timestamptz null,
  search_vector tsvector not null default ''::tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  terminal_at timestamptz null,
  constraint memory_records_pkey primary key (id),
  constraint memory_records_workspace_id_id_key unique (workspace_id, id),
  constraint memory_records_anchor_key unique (workspace_id, id, scope, anchor_id),
  constraint memory_records_anchor_kind_key unique (workspace_id, id, scope, anchor_id, kind),
  constraint memory_records_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint memory_records_owner_fkey foreign key (workspace_id, owner_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint memory_records_confirmed_by_fkey foreign key (workspace_id, confirmed_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint memory_records_replaces_fkey foreign key (workspace_id, replaces_memory_id, scope, anchor_id, kind) references public.memory_records (workspace_id, id, scope, anchor_id, kind),
  constraint memory_records_superseded_by_fkey foreign key (workspace_id, superseded_by_memory_id, scope, anchor_id, kind) references public.memory_records (workspace_id, id, scope, anchor_id, kind),
  constraint memory_records_scope_check check (scope in ('personal', 'conversation', 'workspace')),
  constraint memory_records_anchor_check check ((scope = 'personal') = (owner_participant_id is not null) and (scope = 'conversation') = (conversation_id is not null)),
  constraint memory_records_anchor_id_check check (anchor_id = case scope when 'personal' then owner_participant_id when 'conversation' then conversation_id else workspace_id end),
  constraint memory_records_kind_check check (kind in ('fact', 'decision', 'instruction', 'preference', 'procedure')),
  constraint memory_records_status_check check (status in ('proposed', 'active', 'disputed', 'superseded', 'archived')),
  constraint memory_records_origin_check check (origin in ('direct', 'ai_extracted')),
  constraint memory_records_version_check check (current_version between 1 and 2147483647),
  constraint memory_records_title_check check (pg_catalog.char_length(title) between 1 and 200 and pg_catalog.char_length(pg_catalog.btrim(title, E' \t\r\n')) >= 1),
  constraint memory_records_summary_check check (summary is null or (pg_catalog.char_length(summary) between 1 and 2000 and pg_catalog.char_length(pg_catalog.btrim(summary, E' \t\r\n')) >= 1)),
  constraint memory_records_body_check check (body is null or (pg_catalog.char_length(body) between 1 and 16000 and pg_catalog.char_length(pg_catalog.btrim(body, E' \t\r\n')) >= 1)),
  constraint memory_records_tags_check check (util.are_valid_memory_labels(tags, 16)),
  constraint memory_records_domains_check check (util.are_valid_memory_labels(knowledge_domains, 8)),
  constraint memory_records_supersede_pair_check check ((status = 'superseded') = (superseded_by_memory_id is not null)),
  constraint memory_records_not_self_check check (superseded_by_memory_id is distinct from id and replaces_memory_id is distinct from id),
  constraint memory_records_confirmed_pair_check check ((confirmed_by_participant_id is null) = (confirmed_at is null)),
  constraint memory_records_governance_check check (kind not in ('decision', 'instruction') or status in ('proposed', 'archived') or confirmed_by_participant_id is not null),
  constraint memory_records_ai_origin_check check (origin = 'direct' or status in ('proposed', 'archived') or confirmed_by_participant_id is not null),
  constraint memory_records_terminal_pair_check check ((status in ('superseded', 'archived')) = (terminal_at is not null))
);

create table if not exists public.memory_versions (
  workspace_id uuid not null,
  memory_id uuid not null,
  scope text not null,
  anchor_id uuid not null,
  kind text not null,
  version integer not null,
  from_status text null,
  action text not null,
  status text not null,
  title text not null,
  summary text null,
  body text null,
  tags text[] not null default '{}'::text[],
  knowledge_domains text[] not null default '{}'::text[],
  sources jsonb not null default '[]'::jsonb,
  confirmed_by_participant_id uuid null,
  confirmed_at timestamptz null,
  author_participant_id uuid not null,
  author_kind text not null,
  change_reason text null,
  related_memory_id uuid null,
  idempotency_key text null,
  payload_hash text null,
  created_at timestamptz not null default now(),
  constraint memory_versions_pkey primary key (workspace_id, memory_id, version),
  constraint memory_versions_action_key unique (workspace_id, memory_id, version, action),
  constraint memory_versions_author_idempotency_key unique (workspace_id, author_participant_id, idempotency_key),
  constraint memory_versions_memory_fkey foreign key (workspace_id, memory_id, scope, anchor_id, kind) references public.memory_records (workspace_id, id, scope, anchor_id, kind) on delete cascade,
  constraint memory_versions_related_fkey foreign key (workspace_id, related_memory_id, scope, anchor_id, kind) references public.memory_records (workspace_id, id, scope, anchor_id, kind) deferrable initially deferred,
  constraint memory_versions_author_fkey foreign key (workspace_id, author_participant_id, author_kind) references public.participants (workspace_id, id, kind) on delete restrict,
  constraint memory_versions_confirmed_by_fkey foreign key (workspace_id, confirmed_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint memory_versions_version_check check (version between 1 and 2147483647),
  constraint memory_versions_first_check check ((version = 1) = (from_status is null)),
  constraint memory_versions_edge_check check (
    (from_status is null and ((action = 'create' and status in ('proposed', 'active')) or (action = 'extract' and status = 'proposed')))
    or (from_status is not distinct from 'proposed' and ((action = 'update' and status = 'proposed') or (action = 'confirm' and status = 'active') or (action = 'reject' and status = 'archived')))
    or (from_status is not distinct from 'active' and ((action = 'update' and status = 'active') or (action = 'dispute' and status = 'disputed') or (action = 'supersede' and status = 'superseded') or (action = 'archive' and status = 'archived')))
    or (from_status is not distinct from 'disputed' and ((action = 'resolve' and status = 'active') or (action = 'supersede' and status = 'superseded') or (action = 'archive' and status = 'archived')))
  ),
  constraint memory_versions_related_check check ((action <> 'supersede' or related_memory_id is not null) and (related_memory_id is null or action in ('supersede', 'dispute')) and related_memory_id is distinct from memory_id),
  constraint memory_versions_confirmed_pair_check check ((confirmed_by_participant_id is null) = (confirmed_at is null)),
  constraint memory_versions_author_kind_check check (author_kind in ('human', 'agent', 'service')),
  constraint memory_versions_review_author_check check (action not in ('confirm', 'reject') or author_kind = 'human'),
  constraint memory_versions_governance_author_check check (kind not in ('decision', 'instruction') or author_kind = 'human' or (action in ('create', 'extract', 'update') and status = 'proposed')),
  constraint memory_versions_personal_author_check check (scope <> 'personal' or author_participant_id = anchor_id),
  constraint memory_versions_personal_proposal_check check (scope <> 'personal' or status <> 'proposed' or author_kind = 'human'),
  constraint memory_versions_title_check check (pg_catalog.char_length(title) between 1 and 200),
  constraint memory_versions_summary_check check (summary is null or pg_catalog.char_length(summary) between 1 and 2000),
  constraint memory_versions_body_check check (body is null or pg_catalog.char_length(body) between 1 and 16000),
  constraint memory_versions_tags_check check (util.are_valid_memory_labels(tags, 16)),
  constraint memory_versions_domains_check check (util.are_valid_memory_labels(knowledge_domains, 8)),
  constraint memory_versions_sources_check check (util.are_valid_memory_sources(sources)),
  constraint memory_versions_reason_check check (change_reason is null or (pg_catalog.char_length(change_reason) between 1 and 2000 and pg_catalog.char_length(pg_catalog.btrim(change_reason, E' \t\r\n')) >= 1)),
  constraint memory_versions_key_pair_check check ((idempotency_key is null) = (payload_hash is null)),
  constraint memory_versions_key_check check (idempotency_key is null or pg_catalog.char_length(idempotency_key) between 1 and 256),
  constraint memory_versions_key_prefix_check check ((action = 'extract' and idempotency_key is not null and idempotency_key ~ '^extract:[0-9a-f]{64}:[0-9]{1,2}$') or (action <> 'extract' and (idempotency_key is null or idempotency_key !~ '^extract:'))),
  constraint memory_versions_hash_check check (payload_hash is null or payload_hash ~ '^[0-9a-f]{64}$')
);

create table if not exists public.memory_conflicts (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  memory_id uuid not null,
  scope text not null,
  anchor_id uuid not null,
  kind text not null,
  conflicting_memory_id uuid null,
  reason text not null,
  claim text null,
  status text not null default 'open',
  opened_version integer not null,
  opened_action text not null default 'dispute',
  raised_by_participant_id uuid not null,
  resolution_version integer null,
  resolution_action text null,
  resolved_by_participant_id uuid null,
  resolution_note text null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz null,
  constraint memory_conflicts_pkey primary key (id),
  constraint memory_conflicts_workspace_id_id_key unique (workspace_id, id),
  constraint memory_conflicts_memory_fkey foreign key (workspace_id, memory_id, scope, anchor_id, kind) references public.memory_records (workspace_id, id, scope, anchor_id, kind) on delete cascade,
  constraint memory_conflicts_conflicting_fkey foreign key (workspace_id, conflicting_memory_id, scope, anchor_id, kind) references public.memory_records (workspace_id, id, scope, anchor_id, kind) deferrable initially deferred,
  constraint memory_conflicts_opened_version_fkey foreign key (workspace_id, memory_id, opened_version, opened_action) references public.memory_versions (workspace_id, memory_id, version, action) on delete cascade,
  constraint memory_conflicts_resolution_version_fkey foreign key (workspace_id, memory_id, resolution_version, resolution_action) references public.memory_versions (workspace_id, memory_id, version, action) on delete cascade,
  constraint memory_conflicts_raised_by_fkey foreign key (workspace_id, raised_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint memory_conflicts_resolved_by_fkey foreign key (workspace_id, resolved_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint memory_conflicts_status_check check (status in ('open', 'resolved_kept', 'resolved_updated', 'resolved_superseded', 'resolved_archived')),
  constraint memory_conflicts_opened_action_check check (opened_action = 'dispute'),
  constraint memory_conflicts_resolution_pair_check check ((status = 'open') = (resolution_version is null) and (status = 'open') = (resolution_action is null) and (status = 'open') = (resolved_by_participant_id is null) and (status = 'open') = (resolved_at is null)),
  constraint memory_conflicts_resolution_action_check check (status = 'open' or (status in ('resolved_kept', 'resolved_updated') and resolution_action is not distinct from 'resolve') or (status = 'resolved_superseded' and resolution_action is not distinct from 'supersede') or (status = 'resolved_archived' and resolution_action is not distinct from 'archive')),
  constraint memory_conflicts_order_check check (resolution_version is null or resolution_version = opened_version + 1),
  constraint memory_conflicts_not_self_check check (conflicting_memory_id is distinct from memory_id),
  constraint memory_conflicts_reason_check check (pg_catalog.char_length(reason) between 1 and 2000 and pg_catalog.char_length(pg_catalog.btrim(reason, E' \t\r\n')) >= 1),
  constraint memory_conflicts_claim_check check (claim is null or (pg_catalog.char_length(claim) between 1 and 4000 and pg_catalog.char_length(pg_catalog.btrim(claim, E' \t\r\n')) >= 1)),
  constraint memory_conflicts_note_check check (resolution_note is null or (pg_catalog.char_length(resolution_note) between 1 and 2000 and pg_catalog.char_length(pg_catalog.btrim(resolution_note, E' \t\r\n')) >= 1))
);

create unique index if not exists memory_conflicts_one_open_key
  on public.memory_conflicts (workspace_id, memory_id)
  where status = 'open';

create table if not exists public.handoff_memories (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  handoff_id uuid not null,
  position integer not null,
  memory_id uuid not null,
  memory_scope text not null,
  memory_anchor_id uuid not null,
  pinned_version integer not null,
  note text null,
  created_at timestamptz not null default now(),
  constraint handoff_memories_pkey primary key (id),
  constraint handoff_memories_workspace_id_id_key unique (workspace_id, id),
  constraint handoff_memories_handoff_position_key unique (workspace_id, handoff_id, position),
  constraint handoff_memories_handoff_memory_key unique (workspace_id, handoff_id, memory_id),
  constraint handoff_memories_handoff_fkey foreign key (workspace_id, conversation_id, handoff_id) references public.handoffs (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_memories_memory_fkey foreign key (workspace_id, memory_id, memory_scope, memory_anchor_id) references public.memory_records (workspace_id, id, scope, anchor_id) on delete cascade,
  constraint handoff_memories_version_fkey foreign key (workspace_id, memory_id, pinned_version) references public.memory_versions (workspace_id, memory_id, version) on delete cascade,
  constraint handoff_memories_scope_check check (memory_scope in ('conversation', 'workspace')),
  constraint handoff_memories_workspace_anchor_check check (memory_scope <> 'workspace' or memory_anchor_id = workspace_id),
  constraint handoff_memories_position_check check (position between 1 and 20),
  constraint handoff_memories_note_check check (note is null or (pg_catalog.char_length(note) between 1 and 500 and pg_catalog.char_length(pg_catalog.btrim(note, E' \t\r\n')) >= 1))
);

create table if not exists private.ai_usage_events (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  actor_participant_id uuid not null,
  operation text not null,
  receipt_event_id uuid null,
  prompt_id text not null,
  prompt_version integer not null,
  prompt_sha256 text not null,
  provider text not null,
  model text not null,
  status text not null,
  fallback_used boolean not null,
  error_code text null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  latency_ms integer not null,
  output_item_count integer not null default 0,
  created_memory_ids uuid[] null,
  idempotency_key_sha256 text null,
  payload_hash text null,
  created_at timestamptz not null default now(),
  constraint ai_usage_events_pkey primary key (id),
  constraint ai_usage_events_workspace_actor_id_key unique (workspace_id, actor_participant_id, id),
  constraint ai_usage_events_actor_idempotency_key unique (workspace_id, actor_participant_id, operation, idempotency_key_sha256),
  constraint ai_usage_events_actor_fkey foreign key (workspace_id, actor_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint ai_usage_events_receipt_fkey foreign key (workspace_id, actor_participant_id, receipt_event_id) references private.ai_usage_events (workspace_id, actor_participant_id, id) on delete restrict,
  constraint ai_usage_events_operation_check check (operation in ('memory.extract_candidates', 'memory.detect_conflicts')),
  constraint ai_usage_events_receipt_shape_check check (
    (operation = 'memory.extract_candidates' and receipt_event_id is null and idempotency_key_sha256 is not null
      and created_memory_ids is not null and pg_catalog.cardinality(created_memory_ids) = output_item_count
      and pg_catalog.array_position(created_memory_ids, null::uuid) is null and output_item_count <= 10)
    or (operation = 'memory.detect_conflicts' and receipt_event_id is not null and idempotency_key_sha256 is null and created_memory_ids is null)
  ),
  constraint ai_usage_events_prompt_check check (prompt_id = operation and prompt_version between 1 and 1000 and prompt_sha256 ~ '^[0-9a-f]{64}$'),
  constraint ai_usage_events_provider_check check (pg_catalog.char_length(provider) between 1 and 64 and pg_catalog.char_length(model) between 1 and 128),
  constraint ai_usage_events_status_check check (status in ('ok', 'failed')),
  constraint ai_usage_events_outcome_pair_check check ((status = 'ok') = (error_code is null) and fallback_used = (status = 'failed')),
  constraint ai_usage_events_error_code_check check (error_code is null or error_code in ('timeout', 'provider_error', 'invalid_output', 'disabled')),
  constraint ai_usage_events_counts_check check (input_tokens >= 0 and output_tokens >= 0 and output_item_count between 0 and 50 and latency_ms between 0 and 600000),
  constraint ai_usage_events_key_pair_check check ((idempotency_key_sha256 is null) = (payload_hash is null)),
  constraint ai_usage_events_hash_check check ((idempotency_key_sha256 is null or idempotency_key_sha256 ~ '^[0-9a-f]{64}$') and (payload_hash is null or payload_hash ~ '^[0-9a-f]{64}$'))
);

create unique index if not exists ai_usage_events_receipt_key
  on private.ai_usage_events (workspace_id, receipt_event_id)
  where receipt_event_id is not null;

create index if not exists memory_records_search_vector_gin_idx on public.memory_records using gin (search_vector);
create index if not exists memory_records_tags_gin_idx on public.memory_records using gin (tags);
create index if not exists memory_records_domains_gin_idx on public.memory_records using gin (knowledge_domains);
create index if not exists memory_records_scope_updated_idx on public.memory_records (workspace_id, scope, status, updated_at desc, id desc);
create index if not exists memory_records_conversation_updated_idx on public.memory_records (workspace_id, conversation_id, status, updated_at desc, id desc) where conversation_id is not null;
create index if not exists memory_records_owner_updated_idx on public.memory_records (workspace_id, owner_participant_id, status, updated_at desc, id desc) where owner_participant_id is not null;
create index if not exists memory_conflicts_memory_created_idx on public.memory_conflicts (workspace_id, memory_id, created_at desc, id desc);
create index if not exists memory_versions_related_idx on public.memory_versions (workspace_id, related_memory_id) where related_memory_id is not null;
create index if not exists handoff_memories_memory_idx on public.handoff_memories (workspace_id, memory_id);
create index if not exists ai_usage_events_workspace_created_idx on private.ai_usage_events (workspace_id, created_at desc, id desc);

create or replace function private.memory_create_status(
  p_kind text,
  p_scope text,
  p_authority text,
  p_requested_status text,
  p_origin text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_kind is null or p_kind not in ('fact', 'decision', 'instruction', 'preference', 'procedure') then 'invalid_input'
    when p_scope is null or p_scope not in ('personal', 'conversation', 'workspace') then 'invalid_input'
    when p_authority is null or p_authority not in ('governance', 'human', 'machine') then 'invalid_input'
    when p_requested_status is null or p_requested_status not in ('active', 'proposed') then 'invalid_input'
    when p_origin is null or p_origin not in ('direct', 'ai_extracted') then 'invalid_input'
    when p_origin = 'ai_extracted' and p_scope = 'personal' and p_authority = 'machine' then 'human_confirmation_required'
    when p_origin = 'ai_extracted' then 'proposed'
    when p_scope = 'personal' and p_authority = 'machine' and (p_kind in ('decision', 'instruction') or p_requested_status = 'proposed') then 'human_confirmation_required'
    when p_scope = 'personal' and p_authority = 'machine' then 'active'
    when p_kind in ('decision', 'instruction') and p_authority <> 'governance' then 'proposed'
    else p_requested_status
  end
$$;

create or replace function private.memory_transition_verdict(
  p_from_status text,
  p_action text,
  p_kind text,
  p_authority text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_from_status is null or p_from_status not in ('proposed', 'active', 'disputed', 'superseded', 'archived') then 'invalid_input'
    when p_action is null or p_action not in ('update', 'confirm', 'reject', 'dispute', 'resolve', 'supersede', 'archive') then 'invalid_input'
    when p_kind is null or p_kind not in ('fact', 'decision', 'instruction', 'preference', 'procedure') then 'invalid_input'
    when p_authority is null or p_authority not in ('governance', 'human', 'machine') then 'invalid_input'
    when p_from_status = 'proposed' and p_action = 'update' then 'proposed'
    when p_from_status = 'proposed' and p_action in ('confirm', 'reject') then
      case
        when p_authority = 'machine' then 'human_confirmation_required'
        when p_kind in ('decision', 'instruction') and p_authority <> 'governance' then 'forbidden_authority'
        when p_action = 'confirm' then 'active'
        else 'archived'
      end
    when p_from_status = 'active' and p_action in ('update', 'dispute', 'supersede', 'archive') then
      case
        when p_kind in ('decision', 'instruction') and p_authority = 'machine' then 'human_confirmation_required'
        when p_kind in ('decision', 'instruction') and p_authority <> 'governance' then 'forbidden_authority'
        when p_action = 'update' then 'active'
        when p_action = 'dispute' then 'disputed'
        when p_action = 'supersede' then 'superseded'
        else 'archived'
      end
    when p_from_status = 'disputed' and p_action in ('resolve', 'supersede', 'archive') then
      case
        when p_kind in ('decision', 'instruction') and p_authority = 'machine' then 'human_confirmation_required'
        when p_kind in ('decision', 'instruction') and p_authority <> 'governance' then 'forbidden_authority'
        when p_action = 'resolve' then 'active'
        when p_action = 'supersede' then 'superseded'
        else 'archived'
      end
    else 'invalid_transition'
  end
$$;

create or replace function private.memory_extraction_payload_hash(
  p_conversation_id uuid,
  p_scope text,
  p_message_ids uuid[]
)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'door', 'extract',
          'conversationId', p_conversation_id,
          'scope', p_scope,
          'messageIds', coalesce(
            (
              select pg_catalog.jsonb_agg(mid order by mid::text asc)
                from (
                  select distinct m as mid
                    from pg_catalog.unnest(coalesce(p_message_ids, '{}'::uuid[])) as m
                   where m is not null
                ) s
            ),
            '[]'::jsonb
          )
        )::text,
        'UTF8'
      )
    ),
    'hex'
  )
$$;

create or replace function private.memory_extraction_item_key(
  p_key text,
  p_ordinal integer
)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'extract:'
    || pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_key, 'UTF8')), 'hex')
    || ':'
    || p_ordinal::text
$$;

create or replace function private.memory_records_assert_canonical_tags()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_i integer;
  v_len integer;
begin
  v_len := coalesce(pg_catalog.array_length(new.tags, 1), 0);
  for v_i in 2..v_len loop
    if new.tags[v_i - 1] >= new.tags[v_i] collate "C" then
      raise exception 'memory_records.tags must be strictly ascending and unique' using errcode = '23514';
    end if;
  end loop;

  v_len := coalesce(pg_catalog.array_length(new.knowledge_domains, 1), 0);
  for v_i in 2..v_len loop
    if new.knowledge_domains[v_i - 1] >= new.knowledge_domains[v_i] collate "C" then
      raise exception 'memory_records.knowledge_domains must be strictly ascending and unique' using errcode = '23514';
    end if;
  end loop;

  return new;
end;
$$;

create or replace function private.guard_memory_record_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.scope is distinct from old.scope
     or new.conversation_id is distinct from old.conversation_id
     or new.owner_participant_id is distinct from old.owner_participant_id
     or new.anchor_id is distinct from old.anchor_id
     or new.kind is distinct from old.kind
     or new.origin is distinct from old.origin
     or new.replaces_memory_id is distinct from old.replaces_memory_id
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable memory_record column cannot change' using errcode = '42501';
  end if;

  if old.terminal_at is not null then
    raise exception 'terminal memory_record is immutable' using errcode = '42501';
  end if;

  if new.current_version is distinct from old.current_version + 1 then
    raise exception 'memory_record current_version must increment by 1' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_memory_record_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'memory_records cannot be deleted directly' using errcode = '42501';
  end if;

  if old.scope = 'personal'
     and exists (
       select 1
         from public.participants p
        where p.workspace_id = old.workspace_id
          and p.id = old.owner_participant_id
          and p.revoked_at is not null
     ) then
    return old;
  end if;

  if old.scope = 'conversation'
     and not exists (
       select 1
         from public.conversations c
        where c.workspace_id = old.workspace_id
          and c.id = old.conversation_id
     ) then
    return old;
  end if;

  raise exception 'memory_records cannot be deleted directly' using errcode = '42501';
end;
$$;

create or replace function private.prevent_memory_version_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.memory_records r
     where r.workspace_id = old.workspace_id
       and r.id = old.memory_id
  ) then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.guard_memory_conflict_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if private.current_workspace_id() is not null
       and private.current_workspace_id() is distinct from old.workspace_id then
      raise exception 'memory_conflicts cannot be deleted directly' using errcode = '42501';
    end if;

    if exists (
      select 1
        from public.memory_records r
       where r.workspace_id = old.workspace_id
         and r.id = old.memory_id
    ) then
      raise exception 'memory_conflicts cannot be deleted directly' using errcode = '42501';
    end if;

    return old;
  end if;

  if old.status <> 'open'
     or new.status not in ('resolved_kept', 'resolved_updated', 'resolved_superseded', 'resolved_archived')
     or new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.memory_id is distinct from old.memory_id
     or new.scope is distinct from old.scope
     or new.anchor_id is distinct from old.anchor_id
     or new.kind is distinct from old.kind
     or new.conflicting_memory_id is distinct from old.conflicting_memory_id
     or new.reason is distinct from old.reason
     or new.claim is distinct from old.claim
     or new.opened_version is distinct from old.opened_version
     or new.opened_action is distinct from old.opened_action
     or new.raised_by_participant_id is distinct from old.raised_by_participant_id
     or new.created_at is distinct from old.created_at
     or new.resolution_version is null
     or new.resolution_action is null
     or new.resolved_by_participant_id is null
     or new.resolved_at is null then
    raise exception 'memory_conflict update violates immutability' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_ai_usage_event_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'ai_usage_events is append-only' using errcode = '42501';
end;
$$;

create or replace function private.assert_memory_consistency(
  p_workspace_id uuid,
  p_memory_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec public.memory_records%rowtype;
  v_ver_count integer;
  v_max_ver integer;
  v_head public.memory_versions%rowtype;
  v_open_count integer;
  v_open_ver integer;
begin
  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from p_workspace_id then
    raise exception 'memory consistency check outside bound workspace for %', p_memory_id using errcode = '23514';
  end if;

  select *
    into v_rec
    from public.memory_records r
   where r.workspace_id = p_workspace_id
     and r.id = p_memory_id;

  if not found then
    return;
  end if;

  select pg_catalog.count(*)::integer, pg_catalog.max(v.version)
    into v_ver_count, v_max_ver
    from public.memory_versions v
   where v.workspace_id = p_workspace_id
     and v.memory_id = p_memory_id;

  if v_ver_count <> v_rec.current_version or v_max_ver is distinct from v_rec.current_version then
    raise exception 'memory version chain gap or tail for %', p_memory_id using errcode = '23514';
  end if;

  if exists (
    select 1
      from (
        select
          v.version,
          v.from_status,
          pg_catalog.lag(v.status) over (order by v.version asc) as prev_status
          from public.memory_versions v
         where v.workspace_id = p_workspace_id
           and v.memory_id = p_memory_id
      ) s
     where s.version > 1
       and s.from_status is distinct from s.prev_status
  ) then
    raise exception 'memory version chain prior status mismatch for %', p_memory_id using errcode = '23514';
  end if;

  select *
    into v_head
    from public.memory_versions v
   where v.workspace_id = p_workspace_id
     and v.memory_id = p_memory_id
     and v.version = v_rec.current_version;

  if not found
     or v_rec.status is distinct from v_head.status
     or v_rec.title is distinct from v_head.title
     or v_rec.summary is distinct from v_head.summary
     or v_rec.body is distinct from v_head.body
     or v_rec.tags is distinct from v_head.tags
     or v_rec.knowledge_domains is distinct from v_head.knowledge_domains
     or v_rec.confirmed_by_participant_id is distinct from v_head.confirmed_by_participant_id
     or v_rec.confirmed_at is distinct from v_head.confirmed_at
     or v_rec.updated_at is distinct from v_head.created_at
     or v_rec.superseded_by_memory_id is distinct from (
       case when v_head.action = 'supersede' then v_head.related_memory_id else null end
     )
     or v_rec.terminal_at is distinct from (
       case when v_head.status in ('superseded', 'archived') then v_head.created_at else null end
     ) then
    raise exception 'memory head disagrees with latest version for %', p_memory_id using errcode = '23514';
  end if;

  select pg_catalog.count(*)::integer, pg_catalog.max(c.opened_version)
    into v_open_count, v_open_ver
    from public.memory_conflicts c
   where c.workspace_id = p_workspace_id
     and c.memory_id = p_memory_id
     and c.status = 'open';

  if v_rec.status = 'disputed' then
    if v_open_count <> 1 or v_open_ver is distinct from v_rec.current_version then
      raise exception 'disputed memory must hold one open conflict at current_version for %', p_memory_id using errcode = '23514';
    end if;
  else
    if v_open_count <> 0 then
      raise exception 'non-disputed memory must hold zero open conflicts for %', p_memory_id using errcode = '23514';
    end if;
  end if;
end;
$$;

create or replace function private.memory_records_assert_consistency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_memory_consistency(new.workspace_id, new.id);
  return null;
end;
$$;

create or replace function private.memory_versions_assert_consistency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_memory_consistency(new.workspace_id, new.memory_id);
  return null;
end;
$$;

create or replace function private.memory_conflicts_assert_consistency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_memory_consistency(new.workspace_id, new.memory_id);
  return null;
end;
$$;

create or replace function private.record_memory_audit(
  p_workspace_id uuid,
  p_actor_kind text,
  p_actor_participant_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_actor_kind is null or p_actor_kind not in ('participant', 'system_worker') then
    raise exception 'unsupported memory audit actor kind %', p_actor_kind using errcode = '22023';
  end if;

  if p_event_type is null or p_event_type not in (
    'memory.created',
    'memory.extracted',
    'memory.updated',
    'memory.confirmed',
    'memory.rejected',
    'memory.disputed',
    'memory.resolved',
    'memory.superseded',
    'memory.archived',
    'memory.personal_erased'
  ) then
    raise exception 'unsupported memory audit event type %', p_event_type using errcode = '22023';
  end if;

  insert into public.audit_events (
    workspace_id,
    actor_kind,
    actor_participant_id,
    event_type,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_workspace_id,
    p_actor_kind,
    p_actor_participant_id,
    p_event_type,
    p_entity_type,
    p_entity_id,
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

create or replace function private.erase_personal_memories_on_participant_revoke()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if old.revoked_at is not null or new.revoked_at is null then
    return null;
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from new.workspace_id then
    raise exception 'participant revocation outside the bound workspace' using errcode = '42501';
  end if;

  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'participant revocation must run in read committed' using errcode = '55000';
  end if;

  perform 1
    from public.memory_records r
   where r.workspace_id = new.workspace_id
     and r.owner_participant_id = new.id
     and r.scope = 'personal'
   order by r.id::text
     for update;

  delete from public.memory_records r
   where r.workspace_id = new.workspace_id
     and r.owner_participant_id = new.id
     and r.scope = 'personal';

  perform private.record_memory_audit(
    new.workspace_id,
    'system_worker',
    null,
    'memory.personal_erased',
    'participant',
    new.id,
    '{}'::jsonb
  );
  return null;
end;
$$;

create or replace function private.guard_handoff_export_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.handoff_id is distinct from old.handoff_id
     or new.requested_by_participant_id is distinct from old.requested_by_participant_id
     or new.schema_version is distinct from old.schema_version
     or new.requester_can_read_messages is distinct from old.requester_can_read_messages
     or new.requester_can_read_artefacts is distinct from old.requester_can_read_artefacts
     or new.requester_can_read_memories is distinct from old.requester_can_read_memories
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable handoff export column cannot change' using errcode = '42501';
  end if;

  if new.attempt < old.attempt then
    raise exception 'handoff export attempt cannot decrease' using errcode = '42501';
  end if;

  if old.status in ('ready', 'failed') then
    raise exception 'terminal handoff export is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.notify_realtime_m4_row()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_payload jsonb;
  v_restricted_participant_id uuid := null;
begin
  if v_table = 'public.requests' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.awaiting is distinct from old.awaiting
           or new.transition_count is distinct from old.transition_count
           or new.terminal_at is distinct from old.terminal_at
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'request.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'q', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.artefacts' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.latest_version_number is distinct from old.latest_version_number
           or new.revoked_at is distinct from old.revoked_at
         )
       ) then
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'artefact.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'a', new.id,
          'p', new.restricted_to_participant_id
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.artefact_versions' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.scan_status is distinct from old.scan_status
           or new.revoked_at is distinct from old.revoked_at
           or new.storage_deleted_at is distinct from old.storage_deleted_at
         )
       ) then
      select a.restricted_to_participant_id
        into v_restricted_participant_id
        from public.artefacts a
       where a.workspace_id = new.workspace_id
         and a.id = new.artefact_id;

      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'artefact.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'a', new.artefact_id,
          'p', v_restricted_participant_id
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.handoffs' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.closed_at is distinct from old.closed_at
           or new.latest_message_id is distinct from old.latest_message_id
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'handoff.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'h', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.handoff_exports' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.artefact_id is distinct from old.artefact_id
           or new.artefact_version_id is distinct from old.artefact_version_id
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'handoff.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'h', new.handoff_id,
        'p', new.requested_by_participant_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.knowledge_requests' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and new.status is distinct from old.status
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'knowledge_request.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'k', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.memory_records' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and new.current_version is distinct from old.current_version
       ) then
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'memory.updated',
          'w', new.workspace_id,
          'm', new.id,
          's', case new.scope when 'personal' then 'p' when 'conversation' then 'c' else 'w' end,
          'c', new.conversation_id,
          'p', new.owner_participant_id
        )
      );
    else
      return null;
    end if;
  else
    raise exception 'unexpected m4 realtime trigger table: %', v_table;
  end if;

  perform pg_catalog.pg_notify('nech_realtime', v_payload::text);
  return null;
end;
$$;

create or replace function private.memory_version_snapshot(
  p_workspace_id uuid,
  p_memory_id uuid,
  p_version integer
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', r.id,
    'workspaceId', r.workspace_id,
    'scope', r.scope,
    'conversationId', r.conversation_id,
    'ownerParticipantId', r.owner_participant_id,
    'kind', r.kind,
    'origin', r.origin,
    'replacesMemoryId', r.replaces_memory_id,
    'recordCreatedAt', pg_catalog.to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'version', v.version,
    'status', v.status,
    'title', v.title,
    'summary', v.summary,
    'body', v.body,
    'tags', pg_catalog.to_jsonb(v.tags),
    'knowledgeDomains', pg_catalog.to_jsonb(v.knowledge_domains),
    'confirmedByParticipantId', v.confirmed_by_participant_id,
    'confirmedAt', case when v.confirmed_at is null then null else pg_catalog.to_char(v.confirmed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'supersededByMemoryId', case when v.action = 'supersede' then v.related_memory_id else null end,
    'authorParticipantId', v.author_participant_id,
    'versionCreatedAt', pg_catalog.to_char(v.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
    from public.memory_records r
    join public.memory_versions v
      on v.workspace_id = r.workspace_id
     and v.memory_id = r.id
   where r.workspace_id = p_workspace_id
     and r.id = p_memory_id
     and v.version = p_version
$$;

create or replace function private.find_memory_receipts(
  p_workspace_id uuid,
  p_actor_id uuid,
  p_key text
)
returns table (
  s1_memory_id uuid,
  s1_version integer,
  s1_payload_hash text,
  s1_action text,
  s2_event_id uuid,
  s2_payload_hash text
)
language sql
stable
set search_path = ''
as $$
  with s1 as (
    select mv.memory_id, mv.version, mv.payload_hash, mv.action
      from public.memory_versions mv
     where mv.workspace_id = p_workspace_id
       and mv.author_participant_id = p_actor_id
       and mv.idempotency_key = p_key
     limit 1
  ),
  s2 as (
    select ae.id, ae.payload_hash
      from private.ai_usage_events ae
     where ae.workspace_id = p_workspace_id
       and ae.actor_participant_id = p_actor_id
       and ae.operation = 'memory.extract_candidates'
       and ae.idempotency_key_sha256 = pg_catalog.encode(
         pg_catalog.sha256(pg_catalog.convert_to(p_key, 'UTF8')),
         'hex'
       )
     limit 1
  )
  select
    s1.memory_id,
    s1.version,
    s1.payload_hash,
    s1.action,
    s2.id,
    s2.payload_hash
    from (select 1) as base
    left join s1 on true
    left join s2 on true
$$;

create or replace function private.memory_extraction_receipt(
  p_workspace_id uuid,
  p_receipt_event_id uuid
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'records', coalesce(
      (
        select pg_catalog.jsonb_agg(snap order by ord asc)
          from (
            select
              u.ord,
              private.memory_version_snapshot(p_workspace_id, u.mid, 1) as snap
              from pg_catalog.unnest(e.created_memory_ids) with ordinality as u(mid, ord)
          ) s
         where s.snap is not null
      ),
      '[]'::jsonb
    ),
    'extraction', pg_catalog.jsonb_build_object(
      'status', e.status,
      'errorCode', e.error_code,
      'usage', pg_catalog.jsonb_build_object(
        'operation', e.operation,
        'promptVersion', e.prompt_version,
        'promptSha256', e.prompt_sha256,
        'provider', e.provider,
        'model', e.model,
        'inputTokens', e.input_tokens,
        'outputTokens', e.output_tokens,
        'latencyMs', e.latency_ms
      )
    ),
    'conflictDetection', case
      when d.id is null then null
      else pg_catalog.jsonb_build_object(
        'status', d.status,
        'errorCode', d.error_code,
        'usage', pg_catalog.jsonb_build_object(
          'operation', d.operation,
          'promptVersion', d.prompt_version,
          'promptSha256', d.prompt_sha256,
          'provider', d.provider,
          'model', d.model,
          'inputTokens', d.input_tokens,
          'outputTokens', d.output_tokens,
          'latencyMs', d.latency_ms
        )
      )
    end
  )
    from private.ai_usage_events e
    left join private.ai_usage_events d
      on d.workspace_id = e.workspace_id
     and d.receipt_event_id = e.id
     and d.operation = 'memory.detect_conflicts'
   where e.workspace_id = p_workspace_id
     and e.id = p_receipt_event_id
     and e.operation = 'memory.extract_candidates'
$$;

create or replace function private.create_memory_in_tx(
  p_scope text,
  p_conversation_id uuid,
  p_kind text,
  p_requested_status text,
  p_title text,
  p_summary text,
  p_body text,
  p_tags text[],
  p_knowledge_domains text[],
  p_sources jsonb,
  p_replaces_memory_id uuid,
  p_idempotency_key text
)
returns table (
  outcome text,
  record_json jsonb,
  replayed boolean,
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
  v_requested_status text := coalesce(p_requested_status, 'active');
  v_title text;
  v_summary text := null;
  v_body text := null;
  v_raw_tags text[] := coalesce(p_tags, '{}'::text[]);
  v_raw_domains text[] := coalesce(p_knowledge_domains, '{}'::text[]);
  v_tags text[] := '{}'::text[];
  v_domains text[] := '{}'::text[];
  v_label text;
  v_sources jsonb := coalesce(p_sources, '[]'::jsonb);
  v_anchor_id uuid;
  v_owner_id uuid := null;
  v_payload_hash text;
  v_caller_kind text;
  v_src_elem jsonb;
  v_src_kind text;
  v_src_idx integer := 0;
  v_has_msg_src boolean := false;
  v_has_art_src boolean := false;
  v_has_kr_src boolean := false;
  v_msg_ids uuid[] := '{}'::uuid[];
  v_art_ver_ids uuid[] := '{}'::uuid[];
  v_kr_ids uuid[] := '{}'::uuid[];
  v_peek_conv_ids uuid[] := '{}'::uuid[];
  v_conv_ids uuid[] := '{}'::uuid[];
  v_cid uuid;
  v_conv_rec record;
  v_target_conv_found boolean := false;
  v_target_conv_archived_at timestamptz := null;
  v_receipt record;
  v_authority text;
  v_status text;
  v_rep_peek record;
  v_rep_status text;
  v_verified_art_ver_ids uuid[] := '{}'::uuid[];
  v_msg_rec record;
  v_art_conv_id uuid;
  v_kr_conv_id uuid;
  v_memory_id uuid;
  v_now timestamptz;
  v_confirmed_by uuid := null;
  v_confirmed_at timestamptz := null;
begin
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'memory write RPC must run in read committed' using errcode = '55000';
  end if;

  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_scope is null
     or p_scope not in ('personal', 'conversation', 'workspace')
     or (p_scope = 'conversation') <> (p_conversation_id is not null)
     or p_kind is null
     or p_kind not in ('fact', 'decision', 'instruction', 'preference', 'procedure')
     or v_requested_status not in ('active', 'proposed')
     or p_title is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or p_idempotency_key ~ '^extract:'
     or pg_catalog.array_position(v_raw_tags, null::text) is not null
     or pg_catalog.array_position(v_raw_domains, null::text) is not null
     or not util.are_valid_memory_sources(v_sources) then
    return query select 'invalid_input'::text, null::jsonb, false, null::integer;
    return;
  end if;

  v_title := pg_catalog.btrim(p_title, E' \t\r\n');
  if pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 200 then
    return query select 'invalid_input'::text, null::jsonb, false, null::integer;
    return;
  end if;

  if p_summary is not null then
    v_summary := pg_catalog.btrim(p_summary, E' \t\r\n');
    if pg_catalog.char_length(v_summary) < 1 or pg_catalog.char_length(v_summary) > 2000 then
      return query select 'invalid_input'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  if p_body is not null then
    v_body := pg_catalog.btrim(p_body, E' \t\r\n');
    if pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 16000 then
      return query select 'invalid_input'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_raw_tags, 1), 0) > 0 then
    foreach v_label in array v_raw_tags
    loop
      v_label := pg_catalog.lower(pg_catalog.btrim(v_label, E' \t\r\n'));
      if v_label !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::jsonb, false, null::integer;
        return;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_tags
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_t, E' \t\r\n')) as c
          from pg_catalog.unnest(v_raw_tags) as raw_t
      ) norm;

    if not util.are_valid_memory_labels(v_tags, 16) then
      return query select 'invalid_input'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_raw_domains, 1), 0) > 0 then
    foreach v_label in array v_raw_domains
    loop
      v_label := pg_catalog.lower(pg_catalog.btrim(v_label, E' \t\r\n'));
      if v_label !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::jsonb, false, null::integer;
        return;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_d, E' \t\r\n')) as c
          from pg_catalog.unnest(v_raw_domains) as raw_d
      ) norm;

    if not util.are_valid_memory_labels(v_domains, 8) then
      return query select 'invalid_input'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  if p_scope = 'personal' then
    v_owner_id := v_caller_id;
    v_anchor_id := v_caller_id;
  elsif p_scope = 'conversation' then
    v_anchor_id := p_conversation_id;
  else
    v_anchor_id := v_workspace_id;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'door', 'create',
          'scope', p_scope,
          'conversationId', p_conversation_id,
          'kind', p_kind,
          'requestedStatus', v_requested_status,
          'title', v_title,
          'summary', v_summary,
          'body', v_body,
          'tags', pg_catalog.to_jsonb(v_tags),
          'knowledgeDomains', pg_catalog.to_jsonb(v_domains),
          'sources', v_sources,
          'replacesMemoryId', p_replaces_memory_id
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_principal_kind not in ('human', 'machine') then
    return query select 'forbidden_actor'::text, null::jsonb, false, null::integer;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  if not private.has_scope('memory:write') or not private.has_scope('memory:read') then
    return query select 'forbidden_scope'::text, null::jsonb, false, null::integer;
    return;
  end if;

  select p.kind
    into v_caller_kind
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.revoked_at is null
     and p.kind <> 'external_contact'
   for share;

  if not found then
    return query select 'forbidden_participant'::text, null::jsonb, false, null::integer;
    return;
  end if;

  for v_src_elem in select value from pg_catalog.jsonb_array_elements(v_sources)
  loop
    v_src_kind := v_src_elem->>'kind';
    if v_src_kind = 'message' then
      v_has_msg_src := true;
      v_msg_ids := v_msg_ids || (v_src_elem->>'messageId')::uuid;
    elsif v_src_kind = 'artefact_version' then
      v_has_art_src := true;
      v_art_ver_ids := v_art_ver_ids || (v_src_elem->>'artefactVersionId')::uuid;
    elsif v_src_kind = 'knowledge_request' then
      v_has_kr_src := true;
      v_kr_ids := v_kr_ids || (v_src_elem->>'knowledgeRequestId')::uuid;
    end if;
  end loop;

  if p_conversation_id is not null then
    v_peek_conv_ids := v_peek_conv_ids || p_conversation_id;
  end if;

  if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
    select coalesce(pg_catalog.array_agg(distinct m.conversation_id), '{}'::uuid[])
      into v_conv_ids
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids);
    v_peek_conv_ids := v_peek_conv_ids || v_conv_ids;
  end if;

  if coalesce(pg_catalog.array_length(v_art_ver_ids, 1), 0) > 0 then
    select coalesce(pg_catalog.array_agg(distinct p.conversation_id), '{}'::uuid[])
      into v_conv_ids
      from private.peek_artefact_version_conversations_in_tx(v_art_ver_ids) as p;
    v_peek_conv_ids := v_peek_conv_ids || v_conv_ids;
  end if;

  if coalesce(pg_catalog.array_length(v_kr_ids, 1), 0) > 0 then
    select coalesce(pg_catalog.array_agg(distinct kr.conversation_id), '{}'::uuid[])
      into v_conv_ids
      from public.knowledge_requests kr
     where kr.workspace_id = v_workspace_id
       and kr.id = any(v_kr_ids);
    v_peek_conv_ids := v_peek_conv_ids || v_conv_ids;
  end if;

  select coalesce(pg_catalog.array_agg(d.cid order by d.cid::text asc), '{}'::uuid[])
    into v_conv_ids
    from (
      select distinct cid
        from pg_catalog.unnest(v_peek_conv_ids) as cid
       where cid is not null
    ) as d;

  foreach v_cid in array v_conv_ids
  loop
    select c.id, c.archived_at
      into v_conv_rec
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = v_cid
     for share;

    if found and v_cid = p_conversation_id then
      v_target_conv_found := true;
      v_target_conv_archived_at := v_conv_rec.archived_at;
    end if;
  end loop;

  if coalesce(pg_catalog.array_length(v_conv_ids, 1), 0) > 0 then
    perform 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = any(v_conv_ids)
       and cm.participant_id = v_caller_id
     order by cm.conversation_id::text asc, cm.participant_id::text asc
     for share;
  end if;

  if p_scope = 'conversation' then
    if not v_target_conv_found
       or not exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = p_conversation_id
            and cm.participant_id = v_caller_id
            and cm.revoked_at is null
       ) then
      return query select 'forbidden_membership'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    9093,
    pg_catalog.hashtext(v_workspace_id::text || ':' || v_caller_id::text || ':' || p_idempotency_key)
  );

  select *
    into v_receipt
    from private.find_memory_receipts(v_workspace_id, v_caller_id, p_idempotency_key);

  if v_receipt.s2_event_id is not null then
    return query select 'idempotency_conflict'::text, null::jsonb, false, null::integer;
    return;
  end if;

  if v_receipt.s1_memory_id is not null then
    if v_receipt.s1_payload_hash = v_payload_hash and v_receipt.s1_action = 'create' then
      return query select 'ok'::text, private.memory_version_snapshot(v_workspace_id, v_receipt.s1_memory_id, v_receipt.s1_version), true, null::integer;
      return;
    end if;
    return query select 'idempotency_conflict'::text, null::jsonb, false, null::integer;
    return;
  end if;

  if p_scope = 'conversation' and v_target_conv_archived_at is not null then
    return query select 'conversation_archived'::text, null::jsonb, false, null::integer;
    return;
  end if;

  if (v_has_msg_src and not private.has_scope('messages:read'))
     or (v_has_art_src and not private.has_scope('artefacts:read'))
     or (v_has_kr_src and not private.has_scope('knowledge:read')) then
    return query select 'forbidden_scope'::text, null::jsonb, false, null::integer;
    return;
  end if;

  if v_principal_kind = 'machine' then
    v_authority := 'machine';
  elsif p_scope = 'workspace' then
    v_authority := case when private.is_workspace_admin() then 'governance' else 'human' end;
  else
    v_authority := 'governance';
  end if;

  v_status := private.memory_create_status(p_kind, p_scope, v_authority, v_requested_status, 'direct');
  if v_status = 'human_confirmation_required' then
    return query select 'human_confirmation_required'::text, null::jsonb, false, null::integer;
    return;
  end if;
  if v_status not in ('active', 'proposed') then
    return query select 'invalid_input'::text, null::jsonb, false, null::integer;
    return;
  end if;

  if p_replaces_memory_id is not null then
    if v_status <> 'proposed' then
      return query select 'invalid_input'::text, null::jsonb, false, null::integer;
      return;
    end if;

    select r.scope, r.anchor_id, r.kind
      into v_rep_peek
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.id = p_replaces_memory_id;

    if not found
       or v_rep_peek.scope <> p_scope
       or v_rep_peek.anchor_id <> v_anchor_id
       or v_rep_peek.kind <> p_kind then
      return query select 'replacement_unavailable'::text, null::jsonb, false, null::integer;
      return;
    end if;

    select r.status
      into v_rep_status
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.id = p_replaces_memory_id
     for share;

    if not found or v_rep_status <> 'active' then
      return query select 'replacement_unavailable'::text, null::jsonb, false, null::integer;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_kr_ids, 1), 0) > 0 then
    perform 1
      from public.knowledge_requests kr
     where kr.workspace_id = v_workspace_id
       and kr.id = any(v_kr_ids)
     order by kr.id::text asc
     for share;
  end if;

  if coalesce(pg_catalog.array_length(v_art_ver_ids, 1), 0) > 0 then
    select coalesce(pg_catalog.array_agg(v.version_id), '{}'::uuid[])
      into v_verified_art_ver_ids
      from private.lock_and_verify_citable_artefact_versions_in_tx(v_art_ver_ids, v_caller_id) as v;
  end if;

  if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids)
     order by m.id::text asc
     for share;
  end if;

  v_src_idx := 0;
  for v_src_elem in select value from pg_catalog.jsonb_array_elements(v_sources)
  loop
    v_src_kind := v_src_elem->>'kind';
    if v_src_kind = 'message' then
      select m.conversation_id, m.deleted_at
        into v_msg_rec
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.id = (v_src_elem->>'messageId')::uuid;

      if not found
         or v_msg_rec.deleted_at is not null
         or not exists (
           select 1
             from public.conversation_members cm
            where cm.workspace_id = v_workspace_id
              and cm.conversation_id = v_msg_rec.conversation_id
              and cm.participant_id = v_caller_id
              and cm.revoked_at is null
         ) then
        return query select 'invalid_source'::text, null::jsonb, false, v_src_idx;
        return;
      end if;
    elsif v_src_kind = 'artefact_version' then
      if not ((v_src_elem->>'artefactVersionId')::uuid = any(v_verified_art_ver_ids)) then
        return query select 'invalid_source'::text, null::jsonb, false, v_src_idx;
        return;
      end if;

      select a.conversation_id
        into v_art_conv_id
        from public.artefact_versions av
        join public.artefacts a
          on a.workspace_id = av.workspace_id
         and a.id = av.artefact_id
       where av.workspace_id = v_workspace_id
         and av.id = (v_src_elem->>'artefactVersionId')::uuid;

      if not found
         or not exists (
           select 1
             from public.conversation_members cm
            where cm.workspace_id = v_workspace_id
              and cm.conversation_id = v_art_conv_id
              and cm.participant_id = v_caller_id
              and cm.revoked_at is null
         ) then
        return query select 'invalid_source'::text, null::jsonb, false, v_src_idx;
        return;
      end if;
    elsif v_src_kind = 'knowledge_request' then
      select kr.conversation_id
        into v_kr_conv_id
        from public.knowledge_requests kr
       where kr.workspace_id = v_workspace_id
         and kr.id = (v_src_elem->>'knowledgeRequestId')::uuid;

      if not found
         or not exists (
           select 1
             from public.conversation_members cm
            where cm.workspace_id = v_workspace_id
              and cm.conversation_id = v_kr_conv_id
              and cm.participant_id = v_caller_id
              and cm.revoked_at is null
         ) then
        return query select 'invalid_source'::text, null::jsonb, false, v_src_idx;
        return;
      end if;
    end if;
    v_src_idx := v_src_idx + 1;
  end loop;

  v_memory_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();

  if v_status = 'active' and v_principal_kind = 'human' then
    v_confirmed_by := v_caller_id;
    v_confirmed_at := v_now;
  end if;

  insert into public.memory_records (
    id,
    workspace_id,
    scope,
    conversation_id,
    owner_participant_id,
    anchor_id,
    kind,
    status,
    origin,
    current_version,
    title,
    summary,
    body,
    tags,
    knowledge_domains,
    replaces_memory_id,
    superseded_by_memory_id,
    confirmed_by_participant_id,
    confirmed_at,
    created_at,
    updated_at,
    terminal_at
  ) values (
    v_memory_id,
    v_workspace_id,
    p_scope,
    p_conversation_id,
    v_owner_id,
    v_anchor_id,
    p_kind,
    v_status,
    'direct',
    1,
    v_title,
    v_summary,
    v_body,
    v_tags,
    v_domains,
    p_replaces_memory_id,
    null,
    v_confirmed_by,
    v_confirmed_at,
    v_now,
    v_now,
    null
  );

  insert into public.memory_versions (
    workspace_id,
    memory_id,
    scope,
    anchor_id,
    kind,
    version,
    from_status,
    action,
    status,
    title,
    summary,
    body,
    tags,
    knowledge_domains,
    sources,
    confirmed_by_participant_id,
    confirmed_at,
    author_participant_id,
    author_kind,
    change_reason,
    related_memory_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_workspace_id,
    v_memory_id,
    p_scope,
    v_anchor_id,
    p_kind,
    1,
    null,
    'create',
    v_status,
    v_title,
    v_summary,
    v_body,
    v_tags,
    v_domains,
    v_sources,
    v_confirmed_by,
    v_confirmed_at,
    v_caller_id,
    v_caller_kind,
    null,
    null,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  if p_scope <> 'personal' then
    perform private.record_memory_audit(
      v_workspace_id,
      'participant',
      v_caller_id,
      'memory.created',
      'memory_record',
      v_memory_id,
      pg_catalog.jsonb_build_object(
        'scope', p_scope,
        'conversation_id', p_conversation_id,
        'kind', p_kind,
        'version', 1,
        'status', v_status
      )
    );
  end if;

  return query select 'ok'::text, private.memory_version_snapshot(v_workspace_id, v_memory_id, 1), false, null::integer;
end;
$$;

create or replace function private.transition_memory_in_tx(
  p_memory_id uuid,
  p_action text,
  p_expected_version integer,
  p_title text,
  p_summary text,
  p_body text,
  p_tags text[],
  p_knowledge_domains text[],
  p_sources jsonb,
  p_related_memory_id uuid,
  p_resolution text,
  p_reason text,
  p_claim text,
  p_note text,
  p_idempotency_key text,
  p_expected_replaced_version integer
)
returns table (
  outcome text,
  record_json jsonb,
  replaced_json jsonb,
  conflict_memory_id uuid,
  conflict_current_version integer,
  replayed boolean,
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
  v_needs_content boolean := false;
  v_title text := null;
  v_summary text := null;
  v_body text := null;
  v_raw_tags text[];
  v_raw_domains text[];
  v_tags text[] := null;
  v_domains text[] := null;
  v_label text;
  v_reason text := null;
  v_claim text := null;
  v_note text := null;
  v_payload_hash text;
  v_caller_kind text;
  v_target_peek record;
  v_rel_peek record;
  v_rel_peek_found boolean := false;
  v_src_elem jsonb;
  v_src_kind text;
  v_src_idx integer := 0;
  v_has_msg_src boolean := false;
  v_has_art_src boolean := false;
  v_has_kr_src boolean := false;
  v_msg_ids uuid[] := '{}'::uuid[];
  v_art_ver_ids uuid[] := '{}'::uuid[];
  v_kr_ids uuid[] := '{}'::uuid[];
  v_peek_conv_ids uuid[] := '{}'::uuid[];
  v_conv_ids uuid[] := '{}'::uuid[];
  v_cid uuid;
  v_conv_rec record;
  v_target_conv_found boolean := false;
  v_target_conv_archived_at timestamptz := null;
  v_lock_mem_ids uuid[] := '{}'::uuid[];
  v_mutated_mem_ids uuid[] := '{}'::uuid[];
  v_mid uuid;
  v_target public.memory_records%rowtype;
  v_target_found boolean := false;
  v_swap_target public.memory_records%rowtype;
  v_swap_target_found boolean := false;
  v_related public.memory_records%rowtype;
  v_related_found boolean := false;
  v_receipt record;
  v_swap_ver integer;
  v_rep_json jsonb := null;
  v_authority text;
  v_verdict text;
  v_next_status text;
  v_verified_art_ver_ids uuid[] := '{}'::uuid[];
  v_msg_rec record;
  v_art_conv_id uuid;
  v_kr_conv_id uuid;
  v_now timestamptz;
  v_new_version integer;
  v_new_title text;
  v_new_summary text;
  v_new_body text;
  v_new_tags text[];
  v_new_domains text[];
  v_new_sources jsonb;
  v_new_confirmed_by uuid;
  v_new_confirmed_at timestamptz;
  v_new_superseded_by uuid;
  v_new_terminal_at timestamptz;
  v_change_reason text;
  v_swap_new_version integer;
  v_swap_prev_sources jsonb;
  v_conflict_status text;
  v_audit_event text;
begin
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'memory write RPC must run in read committed' using errcode = '55000';
  end if;

  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_memory_id is null
     or p_action is null
     or p_action not in ('update', 'confirm', 'reject', 'dispute', 'resolve', 'supersede', 'archive')
     or p_expected_version is null
     or p_expected_version < 1
     or p_expected_version > 2147483647
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or p_idempotency_key ~ '^extract:' then
    return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if p_action <> 'confirm' and p_expected_replaced_version is not null then
    return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if p_expected_replaced_version is not null
     and (p_expected_replaced_version < 1 or p_expected_replaced_version > 2147483647) then
    return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if p_action = 'resolve' then
    if p_resolution is null or p_resolution not in ('kept', 'updated') then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  elsif p_resolution is not null then
    return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if p_action = 'dispute' then
    if p_reason is null or p_note is not null then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
    v_reason := pg_catalog.btrim(p_reason, E' \t\r\n');
    if pg_catalog.char_length(v_reason) < 1 or pg_catalog.char_length(v_reason) > 2000 then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
    if p_claim is not null then
      v_claim := pg_catalog.btrim(p_claim, E' \t\r\n');
      if pg_catalog.char_length(v_claim) < 1 or pg_catalog.char_length(v_claim) > 4000 then
        return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
        return;
      end if;
    end if;
  else
    if p_reason is not null or p_claim is not null then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
    if p_note is not null then
      v_note := pg_catalog.btrim(p_note, E' \t\r\n');
      if pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 2000 then
        return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
        return;
      end if;
    end if;
  end if;

  if p_action = 'supersede' then
    if p_related_memory_id is null then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  elsif p_action <> 'dispute' and p_related_memory_id is not null then
    return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  v_needs_content := (p_action = 'update') or (p_action = 'resolve' and p_resolution = 'updated');

  if v_needs_content then
    if p_title is null then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
    v_title := pg_catalog.btrim(p_title, E' \t\r\n');
    if pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 200 then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;

    if p_summary is not null then
      v_summary := pg_catalog.btrim(p_summary, E' \t\r\n');
      if pg_catalog.char_length(v_summary) < 1 or pg_catalog.char_length(v_summary) > 2000 then
        return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
        return;
      end if;
    end if;

    if p_body is not null then
      v_body := pg_catalog.btrim(p_body, E' \t\r\n');
      if pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 16000 then
        return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
        return;
      end if;
    end if;

    v_raw_tags := coalesce(p_tags, '{}'::text[]);
    v_raw_domains := coalesce(p_knowledge_domains, '{}'::text[]);
    if pg_catalog.array_position(v_raw_tags, null::text) is not null
       or pg_catalog.array_position(v_raw_domains, null::text) is not null then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;

    v_tags := '{}'::text[];
    if coalesce(pg_catalog.array_length(v_raw_tags, 1), 0) > 0 then
      foreach v_label in array v_raw_tags
      loop
        v_label := pg_catalog.lower(pg_catalog.btrim(v_label, E' \t\r\n'));
        if v_label !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
          return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
          return;
        end if;
      end loop;

      select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
        into v_tags
        from (
          select pg_catalog.lower(pg_catalog.btrim(raw_t, E' \t\r\n')) as c
            from pg_catalog.unnest(v_raw_tags) as raw_t
        ) norm;

      if not util.are_valid_memory_labels(v_tags, 16) then
        return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
        return;
      end if;
    end if;

    v_domains := '{}'::text[];
    if coalesce(pg_catalog.array_length(v_raw_domains, 1), 0) > 0 then
      foreach v_label in array v_raw_domains
      loop
        v_label := pg_catalog.lower(pg_catalog.btrim(v_label, E' \t\r\n'));
        if v_label !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
          return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
          return;
        end if;
      end loop;

      select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
        into v_domains
        from (
          select pg_catalog.lower(pg_catalog.btrim(raw_d, E' \t\r\n')) as c
            from pg_catalog.unnest(v_raw_domains) as raw_d
        ) norm;

      if not util.are_valid_memory_labels(v_domains, 8) then
        return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
        return;
      end if;
    end if;

    if p_sources is not null and not util.are_valid_memory_sources(p_sources) then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  else
    if p_title is not null
       or p_summary is not null
       or p_body is not null
       or p_tags is not null
       or p_knowledge_domains is not null
       or p_sources is not null then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'door', 'transition',
          'memoryId', p_memory_id,
          'action', p_action,
          'expectedVersion', p_expected_version,
          'expectedReplacedVersion', p_expected_replaced_version,
          'title', v_title,
          'summary', v_summary,
          'body', v_body,
          'tags', case when v_tags is null then null else pg_catalog.to_jsonb(v_tags) end,
          'knowledgeDomains', case when v_domains is null then null else pg_catalog.to_jsonb(v_domains) end,
          'sources', p_sources,
          'relatedMemoryId', p_related_memory_id,
          'resolution', p_resolution,
          'reason', v_reason,
          'claim', v_claim,
          'note', v_note
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_principal_kind not in ('human', 'machine') then
    return query select 'forbidden_actor'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  end if;

  if not private.has_scope('memory:write') or not private.has_scope('memory:read') then
    return query select 'forbidden_scope'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  select p.kind
    into v_caller_kind
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.revoked_at is null
     and p.kind <> 'external_contact'
   for share;

  if not found then
    return query select 'forbidden_participant'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  select r.id, r.scope, r.conversation_id, r.owner_participant_id, r.anchor_id, r.kind, r.replaces_memory_id
    into v_target_peek
    from public.memory_records r
   where r.workspace_id = v_workspace_id
     and r.id = p_memory_id;

  if not found then
    return query select 'memory_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if p_related_memory_id is not null then
    select r.id, r.scope, r.anchor_id, r.kind
      into v_rel_peek
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.id = p_related_memory_id;
    v_rel_peek_found := found;
  end if;

  if v_target_peek.conversation_id is not null then
    v_peek_conv_ids := v_peek_conv_ids || v_target_peek.conversation_id;
  end if;

  if v_needs_content and p_sources is not null then
    for v_src_elem in select value from pg_catalog.jsonb_array_elements(p_sources)
    loop
      v_src_kind := v_src_elem->>'kind';
      if v_src_kind = 'message' then
        v_has_msg_src := true;
        v_msg_ids := v_msg_ids || (v_src_elem->>'messageId')::uuid;
      elsif v_src_kind = 'artefact_version' then
        v_has_art_src := true;
        v_art_ver_ids := v_art_ver_ids || (v_src_elem->>'artefactVersionId')::uuid;
      elsif v_src_kind = 'knowledge_request' then
        v_has_kr_src := true;
        v_kr_ids := v_kr_ids || (v_src_elem->>'knowledgeRequestId')::uuid;
      end if;
    end loop;

    if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
      select coalesce(pg_catalog.array_agg(distinct m.conversation_id), '{}'::uuid[])
        into v_conv_ids
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.id = any(v_msg_ids);
      v_peek_conv_ids := v_peek_conv_ids || v_conv_ids;
    end if;

    if coalesce(pg_catalog.array_length(v_art_ver_ids, 1), 0) > 0 then
      select coalesce(pg_catalog.array_agg(distinct p.conversation_id), '{}'::uuid[])
        into v_conv_ids
        from private.peek_artefact_version_conversations_in_tx(v_art_ver_ids) as p;
      v_peek_conv_ids := v_peek_conv_ids || v_conv_ids;
    end if;

    if coalesce(pg_catalog.array_length(v_kr_ids, 1), 0) > 0 then
      select coalesce(pg_catalog.array_agg(distinct kr.conversation_id), '{}'::uuid[])
        into v_conv_ids
        from public.knowledge_requests kr
       where kr.workspace_id = v_workspace_id
         and kr.id = any(v_kr_ids);
      v_peek_conv_ids := v_peek_conv_ids || v_conv_ids;
    end if;
  end if;

  select coalesce(pg_catalog.array_agg(d.cid order by d.cid::text asc), '{}'::uuid[])
    into v_conv_ids
    from (
      select distinct cid
        from pg_catalog.unnest(v_peek_conv_ids) as cid
       where cid is not null
    ) as d;

  foreach v_cid in array v_conv_ids
  loop
    select c.id, c.archived_at
      into v_conv_rec
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = v_cid
     for share;

    if found and v_cid = v_target_peek.conversation_id then
      v_target_conv_found := true;
      v_target_conv_archived_at := v_conv_rec.archived_at;
    end if;
  end loop;

  if coalesce(pg_catalog.array_length(v_conv_ids, 1), 0) > 0 then
    perform 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = any(v_conv_ids)
       and cm.participant_id = v_caller_id
     order by cm.conversation_id::text asc, cm.participant_id::text asc
     for share;
  end if;

  if v_target_peek.scope = 'personal' then
    if v_target_peek.owner_participant_id is distinct from v_caller_id then
      return query select 'memory_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  elsif v_target_peek.scope = 'conversation' then
    if not v_target_conv_found
       or not exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = v_target_peek.conversation_id
            and cm.participant_id = v_caller_id
            and cm.revoked_at is null
       ) then
      return query select 'memory_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  end if;

  if p_related_memory_id is not null then
    if p_related_memory_id = p_memory_id
       or not v_rel_peek_found
       or v_rel_peek.scope <> v_target_peek.scope
       or v_rel_peek.anchor_id <> v_target_peek.anchor_id
       or v_rel_peek.kind <> v_target_peek.kind then
      if p_action = 'supersede' then
        return query select 'replacement_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      else
        return query select 'conflicting_memory_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      end if;
      return;
    end if;
  end if;

  if p_action = 'confirm' then
    if (v_target_peek.replaces_memory_id is not null) <> (p_expected_replaced_version is not null) then
      return query select 'invalid_input'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    9093,
    pg_catalog.hashtext(v_workspace_id::text || ':' || v_caller_id::text || ':' || p_idempotency_key)
  );

  v_lock_mem_ids := array[p_memory_id];
  v_mutated_mem_ids := array[p_memory_id];
  if p_action = 'confirm' and v_target_peek.replaces_memory_id is not null then
    v_lock_mem_ids := v_lock_mem_ids || v_target_peek.replaces_memory_id;
    v_mutated_mem_ids := v_mutated_mem_ids || v_target_peek.replaces_memory_id;
  end if;
  if p_related_memory_id is not null then
    v_lock_mem_ids := v_lock_mem_ids || p_related_memory_id;
  end if;

  select pg_catalog.array_agg(d.mid order by d.mid::text asc)
    into v_lock_mem_ids
    from (
      select distinct mid
        from pg_catalog.unnest(v_lock_mem_ids) as mid
       where mid is not null
    ) as d;

  foreach v_mid in array v_lock_mem_ids
  loop
    if v_mid = p_memory_id then
      select *
        into v_target
        from public.memory_records r
       where r.workspace_id = v_workspace_id
         and r.id = v_mid
       for no key update;
      v_target_found := found;
    elsif p_action = 'confirm' and v_mid = v_target_peek.replaces_memory_id then
      select *
        into v_swap_target
        from public.memory_records r
       where r.workspace_id = v_workspace_id
         and r.id = v_mid
       for no key update;
      v_swap_target_found := found;
    elsif v_mid = p_related_memory_id then
      select *
        into v_related
        from public.memory_records r
       where r.workspace_id = v_workspace_id
         and r.id = v_mid
       for share;
      v_related_found := found;
    end if;
  end loop;

  if not v_target_found then
    return query select 'memory_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  perform 1
    from public.memory_conflicts c
   where c.workspace_id = v_workspace_id
     and c.memory_id = any(v_mutated_mem_ids)
     and c.status = 'open'
   order by c.id::text asc
   for no key update;

  select *
    into v_receipt
    from private.find_memory_receipts(v_workspace_id, v_caller_id, p_idempotency_key);

  if v_receipt.s2_event_id is not null then
    return query select 'idempotency_conflict'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if v_receipt.s1_memory_id is not null then
    if v_receipt.s1_payload_hash = v_payload_hash and v_receipt.s1_memory_id = p_memory_id then
      if p_action = 'confirm' and v_target.replaces_memory_id is not null then
        select mv.version
          into v_swap_ver
          from public.memory_versions mv
         where mv.workspace_id = v_workspace_id
           and mv.memory_id = v_target.replaces_memory_id
           and mv.action = 'supersede'
           and mv.related_memory_id = p_memory_id
         limit 1;

        if found then
          v_rep_json := private.memory_version_snapshot(v_workspace_id, v_target.replaces_memory_id, v_swap_ver);
        end if;
      end if;

      return query select
        'ok'::text,
        private.memory_version_snapshot(v_workspace_id, v_receipt.s1_memory_id, v_receipt.s1_version),
        v_rep_json,
        null::uuid,
        null::integer,
        true,
        null::integer;
      return;
    end if;
    return query select 'idempotency_conflict'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if v_target.current_version <> p_expected_version then
    return query select 'memory_version_conflict'::text, null::jsonb, null::jsonb, v_target.id, v_target.current_version, false, null::integer;
    return;
  end if;

  if p_action = 'confirm' and v_target.replaces_memory_id is not null then
    if not v_swap_target_found then
      return query select 'invalid_transition'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
    if v_swap_target.current_version <> p_expected_replaced_version then
      return query select 'memory_version_conflict'::text, null::jsonb, null::jsonb, v_swap_target.id, v_swap_target.current_version, false, null::integer;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    v_authority := 'machine';
  elsif v_target.scope = 'workspace' then
    v_authority := case when private.is_workspace_admin() then 'governance' else 'human' end;
  else
    v_authority := 'governance';
  end if;

  v_verdict := private.memory_transition_verdict(v_target.status, p_action, v_target.kind, v_authority);
  if v_verdict in ('invalid_transition', 'human_confirmation_required', 'forbidden_authority', 'invalid_input') then
    return query select v_verdict, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;
  v_next_status := v_verdict;

  if p_action = 'confirm' and v_target.replaces_memory_id is not null then
    if v_swap_target.status not in ('active', 'disputed') then
      return query select 'invalid_transition'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  end if;

  if p_action = 'supersede' then
    if not v_related_found
       or v_related.status <> 'active'
       or v_related.scope <> v_target.scope
       or v_related.anchor_id <> v_target.anchor_id
       or v_related.kind <> v_target.kind
       or v_related.id = v_target.id then
      return query select 'replacement_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  elsif p_action = 'dispute' and p_related_memory_id is not null then
    if not v_related_found
       or v_related.scope <> v_target.scope
       or v_related.anchor_id <> v_target.anchor_id
       or v_related.kind <> v_target.kind
       or v_related.id = v_target.id then
      return query select 'conflicting_memory_unavailable'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;
  end if;

  if v_target.scope = 'conversation' and v_target_conv_archived_at is not null then
    return query select 'conversation_archived'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
    return;
  end if;

  if v_needs_content and p_sources is not null then
    if (v_has_msg_src and not private.has_scope('messages:read'))
       or (v_has_art_src and not private.has_scope('artefacts:read'))
       or (v_has_kr_src and not private.has_scope('knowledge:read')) then
      return query select 'forbidden_scope'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, null::integer;
      return;
    end if;

    if coalesce(pg_catalog.array_length(v_kr_ids, 1), 0) > 0 then
      perform 1
        from public.knowledge_requests kr
       where kr.workspace_id = v_workspace_id
         and kr.id = any(v_kr_ids)
       order by kr.id::text asc
       for share;
    end if;

    if coalesce(pg_catalog.array_length(v_art_ver_ids, 1), 0) > 0 then
      select coalesce(pg_catalog.array_agg(v.version_id), '{}'::uuid[])
        into v_verified_art_ver_ids
        from private.lock_and_verify_citable_artefact_versions_in_tx(v_art_ver_ids, v_caller_id) as v;
    end if;

    if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
      perform 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.id = any(v_msg_ids)
       order by m.id::text asc
       for share;
    end if;

    v_src_idx := 0;
    for v_src_elem in select value from pg_catalog.jsonb_array_elements(p_sources)
    loop
      v_src_kind := v_src_elem->>'kind';
      if v_src_kind = 'message' then
        select m.conversation_id, m.deleted_at
          into v_msg_rec
          from public.messages m
         where m.workspace_id = v_workspace_id
           and m.id = (v_src_elem->>'messageId')::uuid;

        if not found
           or v_msg_rec.deleted_at is not null
           or not exists (
             select 1
               from public.conversation_members cm
              where cm.workspace_id = v_workspace_id
                and cm.conversation_id = v_msg_rec.conversation_id
                and cm.participant_id = v_caller_id
                and cm.revoked_at is null
           ) then
          return query select 'invalid_source'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, v_src_idx;
          return;
        end if;
      elsif v_src_kind = 'artefact_version' then
        if not ((v_src_elem->>'artefactVersionId')::uuid = any(v_verified_art_ver_ids)) then
          return query select 'invalid_source'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, v_src_idx;
          return;
        end if;

        select a.conversation_id
          into v_art_conv_id
          from public.artefact_versions av
          join public.artefacts a
            on a.workspace_id = av.workspace_id
           and a.id = av.artefact_id
         where av.workspace_id = v_workspace_id
           and av.id = (v_src_elem->>'artefactVersionId')::uuid;

        if not found
           or not exists (
             select 1
               from public.conversation_members cm
              where cm.workspace_id = v_workspace_id
                and cm.conversation_id = v_art_conv_id
                and cm.participant_id = v_caller_id
                and cm.revoked_at is null
           ) then
          return query select 'invalid_source'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, v_src_idx;
          return;
        end if;
      elsif v_src_kind = 'knowledge_request' then
        select kr.conversation_id
          into v_kr_conv_id
          from public.knowledge_requests kr
         where kr.workspace_id = v_workspace_id
           and kr.id = (v_src_elem->>'knowledgeRequestId')::uuid;

        if not found
           or not exists (
             select 1
               from public.conversation_members cm
              where cm.workspace_id = v_workspace_id
                and cm.conversation_id = v_kr_conv_id
                and cm.participant_id = v_caller_id
                and cm.revoked_at is null
           ) then
          return query select 'invalid_source'::text, null::jsonb, null::jsonb, null::uuid, null::integer, false, v_src_idx;
          return;
        end if;
      end if;
      v_src_idx := v_src_idx + 1;
    end loop;

    v_new_sources := p_sources;
  else
    select mv.sources
      into v_new_sources
      from public.memory_versions mv
     where mv.workspace_id = v_workspace_id
       and mv.memory_id = v_target.id
       and mv.version = v_target.current_version;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_new_version := v_target.current_version + 1;
  if v_needs_content then
    v_new_title := v_title;
    v_new_summary := v_summary;
    v_new_body := v_body;
    v_new_tags := v_tags;
    v_new_domains := v_domains;
  else
    v_new_title := v_target.title;
    v_new_summary := v_target.summary;
    v_new_body := v_target.body;
    v_new_tags := v_target.tags;
    v_new_domains := v_target.knowledge_domains;
  end if;

  if p_action = 'confirm' then
    v_new_confirmed_by := v_caller_id;
    v_new_confirmed_at := v_now;
  else
    v_new_confirmed_by := v_target.confirmed_by_participant_id;
    v_new_confirmed_at := v_target.confirmed_at;
  end if;

  v_new_superseded_by := case when p_action = 'supersede' then p_related_memory_id else null end;
  v_new_terminal_at := case when v_next_status in ('superseded', 'archived') then v_now else null end;
  v_change_reason := case when p_action = 'dispute' then v_reason else v_note end;

  update public.memory_records r
     set status = v_next_status,
         current_version = v_new_version,
         title = v_new_title,
         summary = v_new_summary,
         body = v_new_body,
         tags = v_new_tags,
         knowledge_domains = v_new_domains,
         superseded_by_memory_id = v_new_superseded_by,
         confirmed_by_participant_id = v_new_confirmed_by,
         confirmed_at = v_new_confirmed_at,
         updated_at = v_now,
         terminal_at = v_new_terminal_at
   where r.workspace_id = v_workspace_id
     and r.id = v_target.id;

  if p_action = 'confirm' and v_target.replaces_memory_id is not null then
    v_swap_new_version := v_swap_target.current_version + 1;

    select mv.sources
      into v_swap_prev_sources
      from public.memory_versions mv
     where mv.workspace_id = v_workspace_id
       and mv.memory_id = v_swap_target.id
       and mv.version = v_swap_target.current_version;

    update public.memory_records r
       set status = 'superseded',
           current_version = v_swap_new_version,
           superseded_by_memory_id = v_target.id,
           updated_at = v_now,
           terminal_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_swap_target.id;
  end if;

  insert into public.memory_versions (
    workspace_id,
    memory_id,
    scope,
    anchor_id,
    kind,
    version,
    from_status,
    action,
    status,
    title,
    summary,
    body,
    tags,
    knowledge_domains,
    sources,
    confirmed_by_participant_id,
    confirmed_at,
    author_participant_id,
    author_kind,
    change_reason,
    related_memory_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_workspace_id,
    v_target.id,
    v_target.scope,
    v_target.anchor_id,
    v_target.kind,
    v_new_version,
    v_target.status,
    p_action,
    v_next_status,
    v_new_title,
    v_new_summary,
    v_new_body,
    v_new_tags,
    v_new_domains,
    v_new_sources,
    v_new_confirmed_by,
    v_new_confirmed_at,
    v_caller_id,
    v_caller_kind,
    v_change_reason,
    case when p_action in ('supersede', 'dispute') then p_related_memory_id else null end,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  if p_action = 'confirm' and v_target.replaces_memory_id is not null then
    insert into public.memory_versions (
      workspace_id,
      memory_id,
      scope,
      anchor_id,
      kind,
      version,
      from_status,
      action,
      status,
      title,
      summary,
      body,
      tags,
      knowledge_domains,
      sources,
      confirmed_by_participant_id,
      confirmed_at,
      author_participant_id,
      author_kind,
      change_reason,
      related_memory_id,
      idempotency_key,
      payload_hash,
      created_at
    ) values (
      v_workspace_id,
      v_swap_target.id,
      v_swap_target.scope,
      v_swap_target.anchor_id,
      v_swap_target.kind,
      v_swap_new_version,
      v_swap_target.status,
      'supersede',
      'superseded',
      v_swap_target.title,
      v_swap_target.summary,
      v_swap_target.body,
      v_swap_target.tags,
      v_swap_target.knowledge_domains,
      v_swap_prev_sources,
      v_swap_target.confirmed_by_participant_id,
      v_swap_target.confirmed_at,
      v_caller_id,
      v_caller_kind,
      v_note,
      v_target.id,
      null,
      null,
      v_now
    );
  end if;

  if p_action = 'dispute' then
    insert into public.memory_conflicts (
      workspace_id,
      memory_id,
      scope,
      anchor_id,
      kind,
      conflicting_memory_id,
      reason,
      claim,
      status,
      opened_version,
      opened_action,
      raised_by_participant_id,
      created_at
    ) values (
      v_workspace_id,
      v_target.id,
      v_target.scope,
      v_target.anchor_id,
      v_target.kind,
      p_related_memory_id,
      v_reason,
      v_claim,
      'open',
      v_new_version,
      'dispute',
      v_caller_id,
      v_now
    );
  elsif v_target.status = 'disputed' then
    v_conflict_status := case
      when p_action = 'resolve' and p_resolution = 'kept' then 'resolved_kept'
      when p_action = 'resolve' and p_resolution = 'updated' then 'resolved_updated'
      when p_action = 'supersede' then 'resolved_superseded'
      else 'resolved_archived'
    end;

    update public.memory_conflicts c
       set status = v_conflict_status,
           resolution_version = v_new_version,
           resolution_action = p_action,
           resolved_by_participant_id = v_caller_id,
           resolution_note = v_note,
           resolved_at = v_now
     where c.workspace_id = v_workspace_id
       and c.memory_id = v_target.id
       and c.status = 'open';
  end if;

  if p_action = 'confirm' and v_target.replaces_memory_id is not null and v_swap_target.status = 'disputed' then
    update public.memory_conflicts c
       set status = 'resolved_superseded',
           resolution_version = v_swap_new_version,
           resolution_action = 'supersede',
           resolved_by_participant_id = v_caller_id,
           resolution_note = v_note,
           resolved_at = v_now
     where c.workspace_id = v_workspace_id
       and c.memory_id = v_swap_target.id
       and c.status = 'open';
  end if;

  if v_target.scope <> 'personal' then
    v_audit_event := case p_action
      when 'update' then 'memory.updated'
      when 'confirm' then 'memory.confirmed'
      when 'reject' then 'memory.rejected'
      when 'dispute' then 'memory.disputed'
      when 'resolve' then 'memory.resolved'
      when 'supersede' then 'memory.superseded'
      else 'memory.archived'
    end;

    perform private.record_memory_audit(
      v_workspace_id,
      'participant',
      v_caller_id,
      v_audit_event,
      'memory_record',
      v_target.id,
      pg_catalog.jsonb_build_object(
        'scope', v_target.scope,
        'conversation_id', v_target.conversation_id,
        'kind', v_target.kind,
        'version', v_new_version,
        'status', v_next_status
      )
    );

    if p_action = 'confirm' and v_target.replaces_memory_id is not null then
      perform private.record_memory_audit(
        v_workspace_id,
        'participant',
        v_caller_id,
        'memory.superseded',
        'memory_record',
        v_swap_target.id,
        pg_catalog.jsonb_build_object(
          'scope', v_swap_target.scope,
          'conversation_id', v_swap_target.conversation_id,
          'kind', v_swap_target.kind,
          'version', v_swap_new_version,
          'status', 'superseded'
        )
      );
    end if;
  end if;

  if p_action = 'confirm' and v_target.replaces_memory_id is not null then
    v_rep_json := private.memory_version_snapshot(v_workspace_id, v_swap_target.id, v_swap_new_version);
  end if;

  return query select
    'ok'::text,
    private.memory_version_snapshot(v_workspace_id, v_target.id, v_new_version),
    v_rep_json,
    null::uuid,
    null::integer,
    false,
    null::integer;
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

  return query select 'absent'::text, null::jsonb;
end;
$$;

create or replace function private.record_memory_extraction_in_tx(
  p_conversation_id uuid,
  p_scope text,
  p_messages jsonb,
  p_extraction jsonb,
  p_detection jsonb,
  p_candidates jsonb,
  p_idempotency_key text
)
returns table (
  outcome text,
  receipt_json jsonb,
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
  v_elem jsonb;
  v_prev_msg_text text := null;
  v_msg_text text;
  v_rev_text text;
  v_rev_val bigint;
  v_message_ids uuid[] := '{}'::uuid[];
  v_ext_prompt_ver bigint;
  v_ext_prompt_sha text;
  v_ext_provider text;
  v_ext_model text;
  v_ext_status text;
  v_ext_error text := null;
  v_ext_in_tok bigint;
  v_ext_out_tok bigint;
  v_ext_lat bigint;
  v_det_prompt_ver bigint := null;
  v_det_prompt_sha text := null;
  v_det_provider text := null;
  v_det_model text := null;
  v_det_status text := null;
  v_det_error text := null;
  v_det_in_tok bigint := null;
  v_det_out_tok bigint := null;
  v_det_lat bigint := null;
  v_det_out_count bigint := null;
  v_cand_count integer := 0;
  v_cand jsonb;
  v_cand_kind text;
  v_cand_title text;
  v_cand_summary text;
  v_cand_body text;
  v_raw_label_elem jsonb;
  v_raw_tags text[];
  v_raw_domains text[];
  v_tags text[];
  v_domains text[];
  v_label text;
  v_src_elem jsonb;
  v_src_id_text text;
  v_src_id uuid;
  v_cand_src_ids uuid[];
  v_cand_sources jsonb;
  v_rep_text text;
  v_rep_id uuid;
  v_norm_candidates jsonb := '[]'::jsonb;
  v_anchor_id uuid;
  v_owner_id uuid := null;
  v_payload_hash text;
  v_caller_kind text;
  v_conv_archived_at timestamptz;
  v_receipt record;
  v_authority text;
  v_peek_hint_ids uuid[] := '{}'::uuid[];
  v_hint_peek record;
  v_active_hint_ids uuid[] := '{}'::uuid[];
  v_locked_msg record;
  v_now timestamptz;
  v_receipt_id uuid;
  v_created_ids uuid[] := '{}'::uuid[];
  v_mem_id uuid;
  v_ord integer := 0;
  v_key_sha text;
  v_resolved_rep_id uuid;
begin
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'memory write RPC must run in read committed' using errcode = '55000';
  end if;

  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_scope is null
     or p_scope not in ('conversation', 'personal')
     or p_messages is null
     or pg_catalog.jsonb_typeof(p_messages) <> 'array'
     or p_extraction is null
     or pg_catalog.jsonb_typeof(p_extraction) <> 'object'
     or p_candidates is null
     or pg_catalog.jsonb_typeof(p_candidates) <> 'array'
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or p_idempotency_key ~ '^extract:' then
    return query select 'invalid_input'::text, null::jsonb, false;
    return;
  end if;

  if pg_catalog.jsonb_array_length(p_messages) < 1
     or pg_catalog.jsonb_array_length(p_messages) > 50 then
    return query select 'invalid_input'::text, null::jsonb, false;
    return;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_messages)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object'
       or pg_catalog.jsonb_typeof(v_elem->'messageId') is distinct from 'string'
       or pg_catalog.jsonb_typeof(v_elem->'revision') is distinct from 'number' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_msg_text := v_elem->>'messageId';
    v_rev_text := v_elem->>'revision';
    if v_msg_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_rev_text !~ '^(0|[1-9][0-9]{0,9})$' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_rev_val := v_rev_text::bigint;
    if v_rev_val < 0 or v_rev_val > 2147483647 then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    if v_prev_msg_text is not null and v_msg_text <= v_prev_msg_text then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_prev_msg_text := v_msg_text;
    v_message_ids := v_message_ids || v_msg_text::uuid;
  end loop;

  if pg_catalog.jsonb_typeof(p_extraction->'promptVersion') is distinct from 'number'
     or (p_extraction->>'promptVersion') !~ '^[1-9][0-9]{0,4}$'
     or pg_catalog.jsonb_typeof(p_extraction->'promptSha256') is distinct from 'string'
     or (p_extraction->>'promptSha256') !~ '^[0-9a-f]{64}$'
     or pg_catalog.jsonb_typeof(p_extraction->'provider') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p_extraction->'model') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p_extraction->'status') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p_extraction->'inputTokens') is distinct from 'number'
     or (p_extraction->>'inputTokens') !~ '^(0|[1-9][0-9]{0,9})$'
     or pg_catalog.jsonb_typeof(p_extraction->'outputTokens') is distinct from 'number'
     or (p_extraction->>'outputTokens') !~ '^(0|[1-9][0-9]{0,9})$'
     or pg_catalog.jsonb_typeof(p_extraction->'latencyMs') is distinct from 'number'
     or (p_extraction->>'latencyMs') !~ '^(0|[1-9][0-9]{0,9})$' then
    return query select 'invalid_input'::text, null::jsonb, false;
    return;
  end if;

  v_ext_prompt_ver := (p_extraction->>'promptVersion')::bigint;
  v_ext_prompt_sha := p_extraction->>'promptSha256';
  v_ext_provider := p_extraction->>'provider';
  v_ext_model := p_extraction->>'model';
  v_ext_status := p_extraction->>'status';
  v_ext_in_tok := (p_extraction->>'inputTokens')::bigint;
  v_ext_out_tok := (p_extraction->>'outputTokens')::bigint;
  v_ext_lat := (p_extraction->>'latencyMs')::bigint;

  if v_ext_prompt_ver < 1 or v_ext_prompt_ver > 1000
     or pg_catalog.char_length(v_ext_provider) < 1 or pg_catalog.char_length(v_ext_provider) > 64
     or pg_catalog.char_length(v_ext_model) < 1 or pg_catalog.char_length(v_ext_model) > 128
     or v_ext_status not in ('ok', 'failed')
     or v_ext_in_tok > 2147483647
     or v_ext_out_tok > 2147483647
     or v_ext_lat > 600000 then
    return query select 'invalid_input'::text, null::jsonb, false;
    return;
  end if;

  if v_ext_status = 'ok' then
    if (p_extraction ? 'errorCode') and pg_catalog.jsonb_typeof(p_extraction->'errorCode') <> 'null' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;
    v_ext_error := null;
  else
    if pg_catalog.jsonb_typeof(p_extraction->'errorCode') is distinct from 'string' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;
    v_ext_error := p_extraction->>'errorCode';
    if v_ext_error not in ('timeout', 'provider_error', 'invalid_output', 'disabled') then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;
  end if;

  v_cand_count := pg_catalog.jsonb_array_length(p_candidates);
  if v_cand_count > 10 then
    return query select 'invalid_input'::text, null::jsonb, false;
    return;
  end if;

  if v_ext_status = 'failed' and v_cand_count > 0 then
    return query select 'invalid_input'::text, null::jsonb, false;
    return;
  end if;

  if v_cand_count = 0 then
    if p_detection is not null and pg_catalog.jsonb_typeof(p_detection) <> 'null' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;
  else
    if p_detection is null or pg_catalog.jsonb_typeof(p_detection) <> 'object' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    if pg_catalog.jsonb_typeof(p_detection->'promptVersion') is distinct from 'number'
       or (p_detection->>'promptVersion') !~ '^[1-9][0-9]{0,4}$'
       or pg_catalog.jsonb_typeof(p_detection->'promptSha256') is distinct from 'string'
       or (p_detection->>'promptSha256') !~ '^[0-9a-f]{64}$'
       or pg_catalog.jsonb_typeof(p_detection->'provider') is distinct from 'string'
       or pg_catalog.jsonb_typeof(p_detection->'model') is distinct from 'string'
       or pg_catalog.jsonb_typeof(p_detection->'status') is distinct from 'string'
       or pg_catalog.jsonb_typeof(p_detection->'inputTokens') is distinct from 'number'
       or (p_detection->>'inputTokens') !~ '^(0|[1-9][0-9]{0,9})$'
       or pg_catalog.jsonb_typeof(p_detection->'outputTokens') is distinct from 'number'
       or (p_detection->>'outputTokens') !~ '^(0|[1-9][0-9]{0,9})$'
       or pg_catalog.jsonb_typeof(p_detection->'latencyMs') is distinct from 'number'
       or (p_detection->>'latencyMs') !~ '^(0|[1-9][0-9]{0,9})$'
       or pg_catalog.jsonb_typeof(p_detection->'outputItemCount') is distinct from 'number'
       or (p_detection->>'outputItemCount') !~ '^(0|[1-9][0-9]{0,9})$' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_det_prompt_ver := (p_detection->>'promptVersion')::bigint;
    v_det_prompt_sha := p_detection->>'promptSha256';
    v_det_provider := p_detection->>'provider';
    v_det_model := p_detection->>'model';
    v_det_status := p_detection->>'status';
    v_det_in_tok := (p_detection->>'inputTokens')::bigint;
    v_det_out_tok := (p_detection->>'outputTokens')::bigint;
    v_det_lat := (p_detection->>'latencyMs')::bigint;
    v_det_out_count := (p_detection->>'outputItemCount')::bigint;

    if v_det_prompt_ver < 1 or v_det_prompt_ver > 1000
       or pg_catalog.char_length(v_det_provider) < 1 or pg_catalog.char_length(v_det_provider) > 64
       or pg_catalog.char_length(v_det_model) < 1 or pg_catalog.char_length(v_det_model) > 128
       or v_det_status not in ('ok', 'failed')
       or v_det_in_tok > 2147483647
       or v_det_out_tok > 2147483647
       or v_det_lat > 600000
       or v_det_out_count > 50 then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    if v_det_status = 'ok' then
      if (p_detection ? 'errorCode') and pg_catalog.jsonb_typeof(p_detection->'errorCode') <> 'null' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_det_error := null;
    else
      if pg_catalog.jsonb_typeof(p_detection->'errorCode') is distinct from 'string'
         or v_det_out_count <> 0 then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_det_error := p_detection->>'errorCode';
      if v_det_error not in ('timeout', 'provider_error', 'invalid_output', 'disabled') then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
    end if;
  end if;

  for v_cand in select value from pg_catalog.jsonb_array_elements(p_candidates)
  loop
    if pg_catalog.jsonb_typeof(v_cand) <> 'object'
       or pg_catalog.jsonb_typeof(v_cand->'kind') is distinct from 'string'
       or pg_catalog.jsonb_typeof(v_cand->'title') is distinct from 'string'
       or pg_catalog.jsonb_typeof(v_cand->'sourceMessageIds') is distinct from 'array' then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_cand_kind := v_cand->>'kind';
    if v_cand_kind not in ('fact', 'decision', 'instruction', 'preference', 'procedure') then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_cand_title := pg_catalog.btrim(v_cand->>'title', E' \t\r\n');
    if pg_catalog.char_length(v_cand_title) < 1 or pg_catalog.char_length(v_cand_title) > 200 then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_cand_summary := null;
    if (v_cand ? 'summary') and pg_catalog.jsonb_typeof(v_cand->'summary') <> 'null' then
      if pg_catalog.jsonb_typeof(v_cand->'summary') <> 'string' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_cand_summary := pg_catalog.btrim(v_cand->>'summary', E' \t\r\n');
      if pg_catalog.char_length(v_cand_summary) < 1 or pg_catalog.char_length(v_cand_summary) > 2000 then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
    end if;

    v_cand_body := null;
    if (v_cand ? 'body') and pg_catalog.jsonb_typeof(v_cand->'body') <> 'null' then
      if pg_catalog.jsonb_typeof(v_cand->'body') <> 'string' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_cand_body := pg_catalog.btrim(v_cand->>'body', E' \t\r\n');
      if pg_catalog.char_length(v_cand_body) < 1 or pg_catalog.char_length(v_cand_body) > 16000 then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
    end if;

    v_raw_tags := '{}'::text[];
    v_tags := '{}'::text[];
    if (v_cand ? 'tags') and pg_catalog.jsonb_typeof(v_cand->'tags') <> 'null' then
      if pg_catalog.jsonb_typeof(v_cand->'tags') <> 'array' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      for v_raw_label_elem in select value from pg_catalog.jsonb_array_elements(v_cand->'tags')
      loop
        if pg_catalog.jsonb_typeof(v_raw_label_elem) <> 'string' then
          return query select 'invalid_input'::text, null::jsonb, false;
          return;
        end if;
        v_label := pg_catalog.lower(pg_catalog.btrim(v_raw_label_elem #>> '{}', E' \t\r\n'));
        if v_label !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
          return query select 'invalid_input'::text, null::jsonb, false;
          return;
        end if;
        v_raw_tags := v_raw_tags || v_label;
      end loop;
      if coalesce(pg_catalog.array_length(v_raw_tags, 1), 0) > 0 then
        select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
          into v_tags
          from pg_catalog.unnest(v_raw_tags) as c;
        if not util.are_valid_memory_labels(v_tags, 16) then
          return query select 'invalid_input'::text, null::jsonb, false;
          return;
        end if;
      end if;
    end if;

    v_raw_domains := '{}'::text[];
    v_domains := '{}'::text[];
    if (v_cand ? 'knowledgeDomains') and pg_catalog.jsonb_typeof(v_cand->'knowledgeDomains') <> 'null' then
      if pg_catalog.jsonb_typeof(v_cand->'knowledgeDomains') <> 'array' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      for v_raw_label_elem in select value from pg_catalog.jsonb_array_elements(v_cand->'knowledgeDomains')
      loop
        if pg_catalog.jsonb_typeof(v_raw_label_elem) <> 'string' then
          return query select 'invalid_input'::text, null::jsonb, false;
          return;
        end if;
        v_label := pg_catalog.lower(pg_catalog.btrim(v_raw_label_elem #>> '{}', E' \t\r\n'));
        if v_label !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
          return query select 'invalid_input'::text, null::jsonb, false;
          return;
        end if;
        v_raw_domains := v_raw_domains || v_label;
      end loop;
      if coalesce(pg_catalog.array_length(v_raw_domains, 1), 0) > 0 then
        select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
          into v_domains
          from pg_catalog.unnest(v_raw_domains) as c;
        if not util.are_valid_memory_labels(v_domains, 8) then
          return query select 'invalid_input'::text, null::jsonb, false;
          return;
        end if;
      end if;
    end if;

    if pg_catalog.jsonb_array_length(v_cand->'sourceMessageIds') < 1
       or pg_catalog.jsonb_array_length(v_cand->'sourceMessageIds') > 20 then
      return query select 'invalid_input'::text, null::jsonb, false;
      return;
    end if;

    v_cand_src_ids := '{}'::uuid[];
    v_cand_sources := '[]'::jsonb;
    for v_src_elem in select value from pg_catalog.jsonb_array_elements(v_cand->'sourceMessageIds')
    loop
      if pg_catalog.jsonb_typeof(v_src_elem) <> 'string' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_src_id_text := v_src_elem #>> '{}';
      if v_src_id_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_src_id := v_src_id_text::uuid;
      if v_src_id = any(v_cand_src_ids) or not (v_src_id = any(v_message_ids)) then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_cand_src_ids := v_cand_src_ids || v_src_id;
      v_cand_sources := v_cand_sources || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('kind', 'message', 'messageId', v_src_id)
      );
    end loop;

    v_rep_id := null;
    if (v_cand ? 'replacesMemoryId') and pg_catalog.jsonb_typeof(v_cand->'replacesMemoryId') <> 'null' then
      if pg_catalog.jsonb_typeof(v_cand->'replacesMemoryId') <> 'string' or v_det_status = 'failed' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_rep_text := v_cand->>'replacesMemoryId';
      if v_rep_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::jsonb, false;
        return;
      end if;
      v_rep_id := v_rep_text::uuid;
    end if;

    v_norm_candidates := v_norm_candidates || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'kind', v_cand_kind,
        'title', v_cand_title,
        'summary', v_cand_summary,
        'body', v_cand_body,
        'tags', pg_catalog.to_jsonb(v_tags),
        'knowledgeDomains', pg_catalog.to_jsonb(v_domains),
        'sources', v_cand_sources,
        'replacesMemoryId', v_rep_id
      )
    );
  end loop;

  if p_scope = 'personal' then
    v_owner_id := v_caller_id;
    v_anchor_id := v_caller_id;
  else
    v_anchor_id := p_conversation_id;
  end if;

  v_payload_hash := private.memory_extraction_payload_hash(p_conversation_id, p_scope, v_message_ids);

  if v_principal_kind not in ('human', 'machine') then
    return query select 'forbidden_actor'::text, null::jsonb, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::jsonb, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::jsonb, false;
      return;
    end if;
  end if;

  if not private.has_scope('memory:write')
     or not private.has_scope('memory:read')
     or not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, null::jsonb, false;
    return;
  end if;

  select p.kind
    into v_caller_kind
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.revoked_at is null
     and p.kind <> 'external_contact'
   for share;

  if not found then
    return query select 'forbidden_participant'::text, null::jsonb, false;
    return;
  end if;

  select c.archived_at
    into v_conv_archived_at
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::jsonb, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = v_caller_id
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
    return query select 'forbidden_membership'::text, null::jsonb, false;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    9093,
    pg_catalog.hashtext(v_workspace_id::text || ':' || v_caller_id::text || ':' || p_idempotency_key)
  );

  select *
    into v_receipt
    from private.find_memory_receipts(v_workspace_id, v_caller_id, p_idempotency_key);

  if v_receipt.s1_memory_id is not null then
    return query select 'idempotency_conflict'::text, null::jsonb, false;
    return;
  end if;

  if v_receipt.s2_event_id is not null then
    if v_receipt.s2_payload_hash = v_payload_hash then
      return query select 'ok'::text, private.memory_extraction_receipt(v_workspace_id, v_receipt.s2_event_id), true;
      return;
    end if;
    return query select 'idempotency_conflict'::text, null::jsonb, false;
    return;
  end if;

  if p_scope = 'conversation' and v_conv_archived_at is not null then
    return query select 'conversation_archived'::text, null::jsonb, false;
    return;
  end if;

  if p_scope = 'personal' and v_principal_kind <> 'human' then
    return query select 'human_confirmation_required'::text, null::jsonb, false;
    return;
  end if;

  v_authority := case when v_principal_kind = 'machine' then 'machine' else 'governance' end;

  for v_cand in select value from pg_catalog.jsonb_array_elements(v_norm_candidates)
  loop
    if private.memory_create_status(v_cand->>'kind', p_scope, v_authority, 'proposed', 'ai_extracted') <> 'proposed' then
      return query select 'human_confirmation_required'::text, null::jsonb, false;
      return;
    end if;

    if pg_catalog.jsonb_typeof(v_cand->'replacesMemoryId') = 'string' then
      select r.id
        into v_hint_peek
        from public.memory_records r
       where r.workspace_id = v_workspace_id
         and r.id = (v_cand->>'replacesMemoryId')::uuid
         and r.scope = p_scope
         and r.anchor_id = v_anchor_id
         and r.kind = (v_cand->>'kind');

      if found then
        v_peek_hint_ids := v_peek_hint_ids || v_hint_peek.id;
      end if;
    end if;
  end loop;

  if coalesce(pg_catalog.array_length(v_peek_hint_ids, 1), 0) > 0 then
    select coalesce(pg_catalog.array_agg(d.hid order by d.hid::text asc), '{}'::uuid[])
      into v_peek_hint_ids
      from (
        select distinct hid
          from pg_catalog.unnest(v_peek_hint_ids) as hid
      ) as d;

    perform 1
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.id = any(v_peek_hint_ids)
     order by r.id::text asc
     for share;

    select coalesce(pg_catalog.array_agg(r.id order by r.id::text asc), '{}'::uuid[])
      into v_active_hint_ids
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.id = any(v_peek_hint_ids)
       and r.status = 'active';
  end if;

  perform 1
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.id = any(v_message_ids)
   order by m.id::text asc
   for share;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_messages)
  loop
    select m.conversation_id, m.revision_count, m.deleted_at
      into v_locked_msg
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = (v_elem->>'messageId')::uuid;

    if not found
       or v_locked_msg.conversation_id <> p_conversation_id
       or v_locked_msg.deleted_at is not null
       or v_locked_msg.revision_count <> (v_elem->>'revision')::integer then
      return query select 'messages_changed'::text, null::jsonb, false;
      return;
    end if;
  end loop;

  v_now := pg_catalog.clock_timestamp();
  v_receipt_id := pg_catalog.gen_random_uuid();
  v_key_sha := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(p_idempotency_key, 'UTF8')),
    'hex'
  );

  for v_ord in 1..v_cand_count
  loop
    v_created_ids := v_created_ids || pg_catalog.gen_random_uuid();
  end loop;

  insert into private.ai_usage_events (
    id,
    workspace_id,
    actor_participant_id,
    operation,
    receipt_event_id,
    prompt_id,
    prompt_version,
    prompt_sha256,
    provider,
    model,
    status,
    fallback_used,
    error_code,
    input_tokens,
    output_tokens,
    latency_ms,
    output_item_count,
    created_memory_ids,
    idempotency_key_sha256,
    payload_hash,
    created_at
  ) values (
    v_receipt_id,
    v_workspace_id,
    v_caller_id,
    'memory.extract_candidates',
    null,
    'memory.extract_candidates',
    v_ext_prompt_ver::integer,
    v_ext_prompt_sha,
    v_ext_provider,
    v_ext_model,
    v_ext_status,
    v_ext_status = 'failed',
    v_ext_error,
    v_ext_in_tok::integer,
    v_ext_out_tok::integer,
    v_ext_lat::integer,
    v_cand_count,
    v_created_ids,
    v_key_sha,
    v_payload_hash,
    v_now
  );

  if v_cand_count > 0 then
    insert into private.ai_usage_events (
      workspace_id,
      actor_participant_id,
      operation,
      receipt_event_id,
      prompt_id,
      prompt_version,
      prompt_sha256,
      provider,
      model,
      status,
      fallback_used,
      error_code,
      input_tokens,
      output_tokens,
      latency_ms,
      output_item_count,
      created_memory_ids,
      idempotency_key_sha256,
      payload_hash,
      created_at
    ) values (
      v_workspace_id,
      v_caller_id,
      'memory.detect_conflicts',
      v_receipt_id,
      'memory.detect_conflicts',
      v_det_prompt_ver::integer,
      v_det_prompt_sha,
      v_det_provider,
      v_det_model,
      v_det_status,
      v_det_status = 'failed',
      v_det_error,
      v_det_in_tok::integer,
      v_det_out_tok::integer,
      v_det_lat::integer,
      v_det_out_count::integer,
      null,
      null,
      null,
      v_now
    );
  end if;

  v_ord := 0;
  for v_cand in select value from pg_catalog.jsonb_array_elements(v_norm_candidates)
  loop
    v_ord := v_ord + 1;
    v_mem_id := v_created_ids[v_ord];

    select coalesce(pg_catalog.array_agg(e), '{}'::text[])
      into v_tags
      from pg_catalog.jsonb_array_elements_text(v_cand->'tags') as e;

    select coalesce(pg_catalog.array_agg(e), '{}'::text[])
      into v_domains
      from pg_catalog.jsonb_array_elements_text(v_cand->'knowledgeDomains') as e;

    v_resolved_rep_id := null;
    if pg_catalog.jsonb_typeof(v_cand->'replacesMemoryId') = 'string' then
      v_rep_id := (v_cand->>'replacesMemoryId')::uuid;
      if v_rep_id = any(v_active_hint_ids) then
        if exists (
          select 1
            from public.memory_records r
           where r.workspace_id = v_workspace_id
             and r.id = v_rep_id
             and r.scope = p_scope
             and r.anchor_id = v_anchor_id
             and r.kind = (v_cand->>'kind')
             and r.status = 'active'
        ) then
          v_resolved_rep_id := v_rep_id;
        end if;
      end if;
    end if;

    insert into public.memory_records (
      id,
      workspace_id,
      scope,
      conversation_id,
      owner_participant_id,
      anchor_id,
      kind,
      status,
      origin,
      current_version,
      title,
      summary,
      body,
      tags,
      knowledge_domains,
      replaces_memory_id,
      superseded_by_memory_id,
      confirmed_by_participant_id,
      confirmed_at,
      created_at,
      updated_at,
      terminal_at
    ) values (
      v_mem_id,
      v_workspace_id,
      p_scope,
      case when p_scope = 'conversation' then p_conversation_id else null end,
      v_owner_id,
      v_anchor_id,
      v_cand->>'kind',
      'proposed',
      'ai_extracted',
      1,
      v_cand->>'title',
      v_cand->>'summary',
      v_cand->>'body',
      v_tags,
      v_domains,
      v_resolved_rep_id,
      null,
      null,
      null,
      v_now,
      v_now,
      null
    );

    insert into public.memory_versions (
      workspace_id,
      memory_id,
      scope,
      anchor_id,
      kind,
      version,
      from_status,
      action,
      status,
      title,
      summary,
      body,
      tags,
      knowledge_domains,
      sources,
      confirmed_by_participant_id,
      confirmed_at,
      author_participant_id,
      author_kind,
      change_reason,
      related_memory_id,
      idempotency_key,
      payload_hash,
      created_at
    ) values (
      v_workspace_id,
      v_mem_id,
      p_scope,
      v_anchor_id,
      v_cand->>'kind',
      1,
      null,
      'extract',
      'proposed',
      v_cand->>'title',
      v_cand->>'summary',
      v_cand->>'body',
      v_tags,
      v_domains,
      v_cand->'sources',
      null,
      null,
      v_caller_id,
      v_caller_kind,
      null,
      null,
      private.memory_extraction_item_key(p_idempotency_key, v_ord),
      v_payload_hash,
      v_now
    );
  end loop;

  if p_scope = 'conversation' then
    perform private.record_memory_audit(
      v_workspace_id,
      'participant',
      v_caller_id,
      'memory.extracted',
      'conversation',
      p_conversation_id,
      pg_catalog.jsonb_build_object(
        'scope', p_scope,
        'conversation_id', p_conversation_id,
        'count', v_cand_count,
        'extraction_status', v_ext_status,
        'detection_status', v_det_status
      )
    );
  end if;

  return query select 'ok'::text, private.memory_extraction_receipt(v_workspace_id, v_receipt_id), false;
end;
$$;

create or replace function private.read_memory_version_sources_in_tx(
  p_memory_id uuid,
  p_versions integer[]
)
returns table (
  version integer,
  sources jsonb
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
  v_rec record;
  v_can_msg boolean;
  v_can_art boolean;
  v_can_know boolean;
  v_mv record;
  v_views jsonb;
  v_elem record;
  v_idx integer;
  v_kind text;
  v_msg record;
  v_av record;
  v_kr record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or (v_principal_kind <> 'human' and v_principal_kind <> 'machine')
     or not private.is_active_principal()
     or not private.has_scope('memory:read')
     or p_memory_id is null
     or p_versions is null
     or coalesce(pg_catalog.array_length(p_versions, 1), 0) < 1
     or coalesce(pg_catalog.array_length(p_versions, 1), 0) > 50
     or pg_catalog.array_position(p_versions, null::integer) is not null then
    return;
  end if;

  select r.id, r.scope, r.conversation_id, r.owner_participant_id
    into v_rec
    from public.memory_records r
   where r.workspace_id = v_workspace_id
     and r.id = p_memory_id;

  if not found then
    return;
  end if;

  if v_rec.scope = 'personal' then
    if v_rec.owner_participant_id is distinct from v_caller_id then
      return;
    end if;
  elsif v_rec.scope = 'conversation' then
    if not private.is_conversation_member(v_workspace_id, v_rec.conversation_id) then
      return;
    end if;
  end if;

  v_can_msg := private.has_scope('messages:read');
  v_can_art := private.has_scope('artefacts:read');
  v_can_know := private.has_scope('knowledge:read');

  for v_mv in
    select mv.version, mv.sources
      from public.memory_versions mv
     where mv.workspace_id = v_workspace_id
       and mv.memory_id = p_memory_id
       and mv.version = any(p_versions)
     order by mv.version asc
  loop
    v_views := '[]'::jsonb;
    for v_elem in
      select val, ord
        from pg_catalog.jsonb_array_elements(v_mv.sources) with ordinality as e(val, ord)
    loop
      v_idx := (v_elem.ord - 1)::integer;
      v_kind := v_elem.val->>'kind';
      if v_kind = 'message' then
        if v_can_msg then
          select m.id, m.conversation_id, m.deleted_at
            into v_msg
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.id = (v_elem.val->>'messageId')::uuid;

          if found and private.is_conversation_member(v_workspace_id, v_msg.conversation_id) then
            if v_msg.deleted_at is not null then
              v_views := v_views || pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'deleted')
              );
            else
              v_views := v_views || pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object(
                  'index', v_idx,
                  'redacted', false,
                  'kind', 'message',
                  'messageId', v_msg.id,
                  'conversationId', v_msg.conversation_id
                )
              );
            end if;
          else
            v_views := v_views || pg_catalog.jsonb_build_array(
              pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'access_lost')
            );
          end if;
        else
          v_views := v_views || pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'access_lost')
          );
        end if;
      elsif v_kind = 'artefact_version' then
        if v_can_art then
          select
            av.id,
            av.artefact_id,
            av.version_number,
            av.filename,
            av.scan_status,
            av.storage_deleted_at,
            av.revoked_at as version_revoked_at,
            a.conversation_id,
            a.restricted_to_participant_id,
            a.revoked_at as artefact_revoked_at
            into v_av
            from public.artefact_versions av
            join public.artefacts a
              on a.workspace_id = av.workspace_id
             and a.id = av.artefact_id
           where av.workspace_id = v_workspace_id
             and av.id = (v_elem.val->>'artefactVersionId')::uuid;

          if found
             and private.is_conversation_member(v_workspace_id, v_av.conversation_id)
             and (v_av.restricted_to_participant_id is null or v_av.restricted_to_participant_id = v_caller_id) then
            if v_av.artefact_revoked_at is not null or v_av.version_revoked_at is not null then
              v_views := v_views || pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'revoked')
              );
            elsif v_av.scan_status <> 'clean' or v_av.storage_deleted_at is not null then
              v_views := v_views || pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'quarantined')
              );
            else
              v_views := v_views || pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object(
                  'index', v_idx,
                  'redacted', false,
                  'kind', 'artefact_version',
                  'artefactId', v_av.artefact_id,
                  'artefactVersionId', v_av.id,
                  'versionNumber', v_av.version_number,
                  'filename', v_av.filename
                )
              );
            end if;
          else
            v_views := v_views || pg_catalog.jsonb_build_array(
              pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'access_lost')
            );
          end if;
        else
          v_views := v_views || pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'access_lost')
          );
        end if;
      elsif v_kind = 'knowledge_request' then
        if v_can_know then
          select kr.id, kr.conversation_id
            into v_kr
            from public.knowledge_requests kr
           where kr.workspace_id = v_workspace_id
             and kr.id = (v_elem.val->>'knowledgeRequestId')::uuid;

          if found and private.is_conversation_member(v_workspace_id, v_kr.conversation_id) then
            v_views := v_views || pg_catalog.jsonb_build_array(
              pg_catalog.jsonb_build_object(
                'index', v_idx,
                'redacted', false,
                'kind', 'knowledge_request',
                'knowledgeRequestId', v_kr.id,
                'conversationId', v_kr.conversation_id
              )
            );
          else
            v_views := v_views || pg_catalog.jsonb_build_array(
              pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'access_lost')
            );
          end if;
        else
          v_views := v_views || pg_catalog.jsonb_build_array(
            pg_catalog.jsonb_build_object('index', v_idx, 'redacted', true, 'reason', 'access_lost')
          );
        end if;
      elsif v_kind = 'url' then
        v_views := v_views || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'index', v_idx,
            'redacted', false,
            'kind', 'url',
            'url', v_elem.val->>'url',
            'verified', false
          )
        );
      end if;
    end loop;

    return query select v_mv.version, v_views;
  end loop;
end;
$$;

create or replace function private.peek_memory_conversations_in_tx(
  p_memory_ids uuid[]
)
returns table (
  memory_id uuid,
  conversation_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.conversation_id
    from public.memory_records r
   where r.workspace_id = private.current_workspace_id()
     and p_memory_ids is not null
     and r.id = any(p_memory_ids)
     and r.scope = 'conversation'
     and r.conversation_id is not null
   order by r.id::text asc
$$;

create or replace function private.lock_and_verify_attachable_memories_in_tx(
  p_memory_ids uuid[],
  p_sender_participant_id uuid,
  p_recipient_participant_id uuid
)
returns table (
  memory_id uuid,
  scope text,
  anchor_id uuid,
  current_version integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_unique_ids uuid[];
begin
  if v_workspace_id is null
     or p_sender_participant_id is null
     or p_recipient_participant_id is null
     or p_memory_ids is null
     or coalesce(pg_catalog.array_length(p_memory_ids, 1), 0) = 0 then
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_sender_participant_id
       and p.revoked_at is null
       and p.kind <> 'external_contact'
  ) or not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_recipient_participant_id
       and p.revoked_at is null
       and p.kind <> 'external_contact'
  ) then
    return;
  end if;

  select coalesce(pg_catalog.array_agg(d.mid order by d.mid::text asc), '{}'::uuid[])
    into v_unique_ids
    from (
      select distinct mid
        from pg_catalog.unnest(p_memory_ids) as mid
       where mid is not null
    ) as d;

  perform 1
    from public.memory_records r
   where r.workspace_id = v_workspace_id
     and r.id = any(v_unique_ids)
     and r.scope in ('conversation', 'workspace')
   order by r.id::text asc
   for share;

  return query
    select r.id, r.scope, r.anchor_id, r.current_version
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.id = any(v_unique_ids)
       and r.scope in ('conversation', 'workspace')
       and r.status = 'active'
       and (
         r.scope = 'workspace'
         or (
           exists (
             select 1
               from public.conversation_members cm
              where cm.workspace_id = v_workspace_id
                and cm.conversation_id = r.conversation_id
                and cm.participant_id = p_sender_participant_id
                and cm.revoked_at is null
           )
           and exists (
             select 1
               from public.conversation_members cm
              where cm.workspace_id = v_workspace_id
                and cm.conversation_id = r.conversation_id
                and cm.participant_id = p_recipient_participant_id
                and cm.revoked_at is null
           )
         )
       )
     order by r.id::text asc;
end;
$$;

create or replace function private.load_pinned_memories_in_tx(
  p_pins jsonb,
  p_reader_participant_id uuid,
  p_can_read_memories boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_reader_allowed boolean := false;
  v_out jsonb := '[]'::jsonb;
  v_pin jsonb;
  v_item_id uuid;
  v_pos integer;
  v_mem_id uuid;
  v_mem_scope text;
  v_mem_anchor_id uuid;
  v_pinned_ver integer;
  v_note text;
  v_visible boolean;
  v_row record;
begin
  if v_workspace_id is null
     or p_pins is null
     or pg_catalog.jsonb_typeof(p_pins) <> 'array' then
    return '[]'::jsonb;
  end if;

  if coalesce(p_can_read_memories, false) and p_reader_participant_id is not null then
    select exists (
      select 1
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = p_reader_participant_id
         and p.revoked_at is null
         and p.kind <> 'external_contact'
    ) into v_reader_allowed;
  end if;

  for v_pin in select value from pg_catalog.jsonb_array_elements(p_pins)
  loop
    v_item_id := (v_pin->>'memoryItemId')::uuid;
    v_pos := (v_pin->>'position')::integer;
    v_mem_id := (v_pin->>'memoryId')::uuid;
    v_mem_scope := v_pin->>'memoryScope';
    v_mem_anchor_id := (v_pin->>'memoryAnchorId')::uuid;
    v_pinned_ver := (v_pin->>'pinnedVersion')::integer;
    v_note := v_pin->>'note';

    v_visible := false;
    if v_reader_allowed then
      if v_mem_scope = 'workspace' then
        v_visible := true;
      elsif v_mem_scope = 'conversation' then
        select exists (
          select 1
            from public.conversation_members cm
           where cm.workspace_id = v_workspace_id
             and cm.conversation_id = v_mem_anchor_id
             and cm.participant_id = p_reader_participant_id
             and cm.revoked_at is null
        ) into v_visible;
      end if;
    end if;

    if v_visible then
      select
        r.id,
        r.kind,
        r.scope,
        r.conversation_id,
        r.status as current_status,
        r.current_version,
        v.version,
        v.title,
        v.summary,
        v.body,
        v.tags,
        v.knowledge_domains,
        v.created_at as version_created_at
        into v_row
        from public.memory_records r
        join public.memory_versions v
          on v.workspace_id = r.workspace_id
         and v.memory_id = r.id
       where r.workspace_id = v_workspace_id
         and r.id = v_mem_id
         and r.scope = v_mem_scope
         and r.anchor_id = v_mem_anchor_id
         and v.version = v_pinned_ver;

      if found then
        v_out := v_out || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'memoryItemId', v_item_id,
            'position', v_pos,
            'redacted', false,
            'id', v_row.id,
            'title', v_row.title,
            'version', v_row.version,
            'kind', v_row.kind,
            'scope', v_row.scope,
            'conversationId', v_row.conversation_id,
            'summary', v_row.summary,
            'body', v_row.body,
            'tags', pg_catalog.to_jsonb(v_row.tags),
            'knowledgeDomains', pg_catalog.to_jsonb(v_row.knowledge_domains),
            'versionCreatedAt', pg_catalog.to_char(v_row.version_created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'currentStatus', v_row.current_status,
            'currentVersion', v_row.current_version,
            'note', v_note
          )
        );
      else
        v_out := v_out || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'memoryItemId', v_item_id,
            'position', v_pos,
            'redacted', true,
            'reason', 'access_lost'
          )
        );
      end if;
    else
      v_out := v_out || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'memoryItemId', v_item_id,
          'position', v_pos,
          'redacted', true,
          'reason', 'access_lost'
        )
      );
    end if;
  end loop;

  return v_out;
end;
$$;

create or replace function private.read_handoff_memories_in_tx(
  p_handoff_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_conv_id uuid;
  v_pins jsonb;
  v_can_read_memories boolean;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or p_handoff_id is null
     or not private.is_active_principal()
     or not private.has_scope('handoffs:read') then
    return null;
  end if;

  select h.conversation_id
    into v_conv_id
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = p_handoff_id;

  if not found then
    return null;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_conv_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return null;
  end if;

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
     and hm.handoff_id = p_handoff_id;

  if pg_catalog.jsonb_array_length(v_pins) = 0 then
    return '[]'::jsonb;
  end if;

  v_can_read_memories :=
    (private.current_principal_kind() = 'human' or private.current_principal_kind() = 'machine')
    and private.has_scope('memory:read');

  return private.load_pinned_memories_in_tx(v_pins, v_caller_id, v_can_read_memories);
end;
$$;

drop function if exists private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text);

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
              and ct.revoked_at is null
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
       and (elem->>'sourceConversationId')::uuid = v.conversation_id;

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
       and m.deleted_at is null;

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
     and h.id = p_handoff_id;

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

drop function if exists private.check_handoff_export_requester_auth_in_tx(uuid, uuid, uuid, uuid, boolean);

create or replace function private.check_handoff_export_requester_auth_in_tx(
  p_workspace_id uuid,
  p_participant_id uuid,
  p_credential_id uuid,
  p_connection_id uuid,
  p_lock boolean
)
returns table (
  is_active boolean,
  can_read_handoffs boolean,
  can_read_messages boolean,
  can_read_artefacts boolean,
  can_read_memories boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cred record;
  v_cred_scopes text[] := null;
  v_conn_found boolean := false;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or p_workspace_id is null
     or p_participant_id is null
     or p_workspace_id is distinct from private.current_workspace_id() then
    return query select false, false, false, false, false;
    return;
  end if;

  if p_credential_id is not null then
    if coalesce(p_lock, false) then
      select c.scopes
        into v_cred
        from private.credentials c
       where c.workspace_id = p_workspace_id
         and c.id = p_credential_id
         and c.participant_id = p_participant_id
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
       for share;
    else
      select c.scopes
        into v_cred
        from private.credentials c
       where c.workspace_id = p_workspace_id
         and c.id = p_credential_id
         and c.participant_id = p_participant_id
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp());
    end if;

    if not found then
      return query select false, false, false, false, false;
      return;
    end if;
    v_cred_scopes := v_cred.scopes;
  end if;

  if p_connection_id is not null then
    if coalesce(p_lock, false) then
      perform 1
        from public.connections cn
       where cn.workspace_id = p_workspace_id
         and cn.id = p_connection_id
         and cn.participant_id = p_participant_id
         and cn.revoked_at is null
       for share;
      v_conn_found := found;
    else
      select exists (
        select 1
          from public.connections cn
         where cn.workspace_id = p_workspace_id
           and cn.id = p_connection_id
           and cn.participant_id = p_participant_id
           and cn.revoked_at is null
      ) into v_conn_found;
    end if;

    if not v_conn_found then
      return query select false, false, false, false, false;
      return;
    end if;
  end if;

  return query
    select
      true,
      (v_cred_scopes is null or 'handoffs:read' = any(v_cred_scopes)),
      (v_cred_scopes is null or 'messages:read' = any(v_cred_scopes)),
      (v_cred_scopes is null or 'artefacts:read' = any(v_cred_scopes)),
      (v_cred_scopes is null or 'memory:read' = any(v_cred_scopes));
end;
$$;

drop function if exists private.load_handoff_export_context_in_tx(uuid, uuid);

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
       and ct.revoked_at is null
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
      if not v_is_source_member or not v_can_read_messages then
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
      if not v_is_source_member or not v_can_read_artefacts then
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

drop function if exists private.complete_handoff_export_in_tx(uuid, uuid, text, uuid, uuid, text, text, text, text, bigint, integer, text, integer, boolean, boolean, uuid[]);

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
         and ct.revoked_at is null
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

grant create on schema private to nech_auth_helper, nech_audit_writer, nech_handoff_writer, nech_memory_writer;

alter function private.record_memory_audit(uuid, text, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;

alter function private.check_handoff_export_requester_auth_in_tx(uuid, uuid, uuid, uuid, boolean) owner to nech_auth_helper;

alter function private.read_handoff_memories_in_tx(uuid) owner to nech_handoff_writer;
alter function private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, jsonb) owner to nech_handoff_writer;
alter function private.load_handoff_export_context_in_tx(uuid, uuid) owner to nech_handoff_writer;
alter function private.complete_handoff_export_in_tx(uuid, uuid, text, uuid, uuid, text, text, text, text, bigint, integer, text, integer, boolean, boolean, uuid[], uuid[]) owner to nech_handoff_writer;

alter function private.prevent_memory_record_delete() owner to nech_memory_writer;
alter function private.prevent_memory_version_mutation() owner to nech_memory_writer;
alter function private.guard_memory_conflict_update() owner to nech_memory_writer;
alter function private.prevent_ai_usage_event_mutation() owner to nech_memory_writer;
alter function private.assert_memory_consistency(uuid, uuid) owner to nech_memory_writer;
alter function private.memory_records_assert_consistency() owner to nech_memory_writer;
alter function private.memory_versions_assert_consistency() owner to nech_memory_writer;
alter function private.memory_conflicts_assert_consistency() owner to nech_memory_writer;
alter function private.erase_personal_memories_on_participant_revoke() owner to nech_memory_writer;
alter function private.memory_version_snapshot(uuid, uuid, integer) owner to nech_memory_writer;
alter function private.find_memory_receipts(uuid, uuid, text) owner to nech_memory_writer;
alter function private.memory_extraction_receipt(uuid, uuid) owner to nech_memory_writer;
alter function private.create_memory_in_tx(text, uuid, text, text, text, text, text, text[], text[], jsonb, uuid, text) owner to nech_memory_writer;
alter function private.transition_memory_in_tx(uuid, text, integer, text, text, text, text[], text[], jsonb, uuid, text, text, text, text, text, integer) owner to nech_memory_writer;
alter function private.find_memory_extraction_in_tx(uuid, text, uuid[], text) owner to nech_memory_writer;
alter function private.record_memory_extraction_in_tx(uuid, text, jsonb, jsonb, jsonb, jsonb, text) owner to nech_memory_writer;
alter function private.read_memory_version_sources_in_tx(uuid, integer[]) owner to nech_memory_writer;
alter function private.peek_memory_conversations_in_tx(uuid[]) owner to nech_memory_writer;
alter function private.lock_and_verify_attachable_memories_in_tx(uuid[], uuid, uuid) owner to nech_memory_writer;
alter function private.load_pinned_memories_in_tx(jsonb, uuid, boolean) owner to nech_memory_writer;

revoke create on schema private from nech_auth_helper, nech_audit_writer, nech_handoff_writer, nech_memory_writer;

revoke all on function util.are_valid_memory_labels(text[], integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function util.are_valid_memory_sources(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function util.build_memory_search_vector(text, text, text, text[], text[], text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function util.maintain_memory_search_vector() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;

revoke all on function private.memory_create_status(text, text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.memory_transition_verdict(text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.memory_extraction_payload_hash(uuid, text, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.memory_extraction_item_key(text, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.memory_records_assert_canonical_tags() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.guard_memory_record_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.guard_handoff_export_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.notify_realtime_m4_row() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;

revoke all on function private.record_memory_audit(uuid, text, uuid, text, text, uuid, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;

revoke all on function private.check_handoff_export_requester_auth_in_tx(uuid, uuid, uuid, uuid, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;

revoke all on function private.read_handoff_memories_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.load_handoff_export_context_in_tx(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on function private.complete_handoff_export_in_tx(uuid, uuid, text, uuid, uuid, text, text, text, text, bigint, integer, text, integer, boolean, boolean, uuid[], uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_knowledge_writer, nech_memory_writer;

revoke all on function private.prevent_memory_record_delete() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.prevent_memory_version_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.guard_memory_conflict_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.prevent_ai_usage_event_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.assert_memory_consistency(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.memory_records_assert_consistency() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.memory_versions_assert_consistency() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.memory_conflicts_assert_consistency() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.erase_personal_memories_on_participant_revoke() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.memory_version_snapshot(uuid, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.find_memory_receipts(uuid, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.memory_extraction_receipt(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.create_memory_in_tx(text, uuid, text, text, text, text, text, text[], text[], jsonb, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.transition_memory_in_tx(uuid, text, integer, text, text, text, text[], text[], jsonb, uuid, text, text, text, text, text, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.find_memory_extraction_in_tx(uuid, text, uuid[], text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.record_memory_extraction_in_tx(uuid, text, jsonb, jsonb, jsonb, jsonb, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.read_memory_version_sources_in_tx(uuid, integer[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.peek_memory_conversations_in_tx(uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.lock_and_verify_attachable_memories_in_tx(uuid[], uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.load_pinned_memories_in_tx(jsonb, uuid, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

grant execute on function util.are_valid_memory_labels(text[], integer) to nech_memory_writer;
grant execute on function util.are_valid_memory_sources(jsonb) to nech_memory_writer;
grant execute on function util.build_memory_search_vector(text, text, text, text[], text[], text, text) to nech_memory_writer;

grant execute on function private.read_uuid_claim(text) to nech_memory_writer;
grant execute on function private.current_workspace_id() to nech_memory_writer;
grant execute on function private.current_participant_id() to nech_memory_writer;
grant execute on function private.current_credential_id() to nech_memory_writer;
grant execute on function private.current_connection_id() to nech_memory_writer;
grant execute on function private.current_principal_kind() to nech_memory_writer;
grant execute on function private.is_active_principal() to nech_memory_writer;
grant execute on function private.has_scope(text) to nech_memory_writer;
grant execute on function private.is_workspace_admin() to nech_memory_writer;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_memory_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_memory_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_memory_writer;
grant execute on function private.peek_artefact_version_conversations_in_tx(uuid[]) to nech_memory_writer;
grant execute on function private.lock_and_verify_citable_artefact_versions_in_tx(uuid[], uuid) to nech_memory_writer;
grant execute on function private.record_memory_audit(uuid, text, uuid, text, text, uuid, jsonb) to nech_memory_writer;
grant execute on function private.memory_create_status(text, text, text, text, text) to nech_memory_writer;
grant execute on function private.memory_transition_verdict(text, text, text, text) to nech_memory_writer;
grant execute on function private.memory_extraction_payload_hash(uuid, text, uuid[]) to nech_memory_writer;
grant execute on function private.memory_extraction_item_key(text, integer) to nech_memory_writer;

grant execute on function private.create_memory_in_tx(text, uuid, text, text, text, text, text, text[], text[], jsonb, uuid, text) to nech_tenant;
grant execute on function private.transition_memory_in_tx(uuid, text, integer, text, text, text, text[], text[], jsonb, uuid, text, text, text, text, text, integer) to nech_tenant;
grant execute on function private.find_memory_extraction_in_tx(uuid, text, uuid[], text) to nech_tenant;
grant execute on function private.record_memory_extraction_in_tx(uuid, text, jsonb, jsonb, jsonb, jsonb, text) to nech_tenant;
grant execute on function private.read_memory_version_sources_in_tx(uuid, integer[]) to nech_tenant;

grant execute on function private.peek_memory_conversations_in_tx(uuid[]) to nech_handoff_writer;
grant execute on function private.lock_and_verify_attachable_memories_in_tx(uuid[], uuid, uuid) to nech_handoff_writer;
grant execute on function private.load_pinned_memories_in_tx(jsonb, uuid, boolean) to nech_handoff_writer;

grant execute on function private.check_handoff_export_requester_auth_in_tx(uuid, uuid, uuid, uuid, boolean) to nech_handoff_writer;
grant execute on function private.read_handoff_memories_in_tx(uuid) to nech_tenant;
grant execute on function private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, jsonb) to nech_tenant;
grant execute on function private.load_handoff_export_context_in_tx(uuid, uuid) to nech_worker;
grant execute on function private.complete_handoff_export_in_tx(uuid, uuid, text, uuid, uuid, text, text, text, text, bigint, integer, text, integer, boolean, boolean, uuid[], uuid[]) to nech_worker;

drop trigger if exists memory_records_assert_canonical_tags on public.memory_records;
create trigger memory_records_assert_canonical_tags
  before insert or update of tags, knowledge_domains on public.memory_records
  for each row execute function private.memory_records_assert_canonical_tags();

drop trigger if exists memory_records_maintain_search_vector on public.memory_records;
create trigger memory_records_maintain_search_vector
  before insert or update of title, summary, body, tags, knowledge_domains on public.memory_records
  for each row execute function util.maintain_memory_search_vector();

drop trigger if exists memory_records_guard_update on public.memory_records;
create trigger memory_records_guard_update
  before update on public.memory_records
  for each row execute function private.guard_memory_record_update();

drop trigger if exists memory_records_prevent_delete on public.memory_records;
create trigger memory_records_prevent_delete
  before delete on public.memory_records
  for each row execute function private.prevent_memory_record_delete();

drop trigger if exists memory_records_notify_realtime_m4 on public.memory_records;
create trigger memory_records_notify_realtime_m4
  after insert or update of current_version on public.memory_records
  for each row execute function private.notify_realtime_m4_row();

drop trigger if exists memory_records_assert_consistency on public.memory_records;
create constraint trigger memory_records_assert_consistency
  after insert or update on public.memory_records
  deferrable initially deferred
  for each row execute function private.memory_records_assert_consistency();

drop trigger if exists memory_versions_prevent_mutation on public.memory_versions;
create trigger memory_versions_prevent_mutation
  before update or delete on public.memory_versions
  for each row execute function private.prevent_memory_version_mutation();

drop trigger if exists memory_versions_assert_consistency on public.memory_versions;
create constraint trigger memory_versions_assert_consistency
  after insert on public.memory_versions
  deferrable initially deferred
  for each row execute function private.memory_versions_assert_consistency();

drop trigger if exists memory_conflicts_guard_mutation on public.memory_conflicts;
create trigger memory_conflicts_guard_mutation
  before update or delete on public.memory_conflicts
  for each row execute function private.guard_memory_conflict_update();

drop trigger if exists memory_conflicts_assert_consistency on public.memory_conflicts;
create constraint trigger memory_conflicts_assert_consistency
  after insert or update on public.memory_conflicts
  deferrable initially deferred
  for each row execute function private.memory_conflicts_assert_consistency();

drop trigger if exists handoff_memories_prevent_mutation on public.handoff_memories;
create trigger handoff_memories_prevent_mutation
  before update or delete on public.handoff_memories
  for each row execute function private.prevent_handoff_child_mutation();

drop trigger if exists ai_usage_events_prevent_mutation on private.ai_usage_events;
create trigger ai_usage_events_prevent_mutation
  before update or delete on private.ai_usage_events
  for each row execute function private.prevent_ai_usage_event_mutation();

drop trigger if exists participants_erase_personal_memories on public.participants;
create trigger participants_erase_personal_memories
  after update of revoked_at on public.participants
  for each row execute function private.erase_personal_memories_on_participant_revoke();

alter table public.memory_records enable row level security;
alter table public.memory_records force row level security;

alter table public.memory_versions enable row level security;
alter table public.memory_versions force row level security;

alter table public.memory_conflicts enable row level security;
alter table public.memory_conflicts force row level security;

alter table public.handoff_memories enable row level security;
alter table public.handoff_memories force row level security;

alter table private.ai_usage_events enable row level security;
alter table private.ai_usage_events force row level security;

drop policy if exists memory_records_select_reader on public.memory_records;
create policy memory_records_select_reader on public.memory_records
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and (private.current_principal_kind() = 'human' or private.current_principal_kind() = 'machine')
    and private.has_scope('memory:read')
    and (
      (scope = 'personal' and owner_participant_id = private.current_participant_id())
      or (scope = 'conversation' and private.is_conversation_member(workspace_id, conversation_id))
      or scope = 'workspace'
    )
  );

drop policy if exists memory_versions_select_reader on public.memory_versions;
create policy memory_versions_select_reader on public.memory_versions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and exists (
      select 1
        from public.memory_records r
       where r.workspace_id = memory_versions.workspace_id
         and r.id = memory_versions.memory_id
    )
  );

drop policy if exists memory_conflicts_select_reader on public.memory_conflicts;
create policy memory_conflicts_select_reader on public.memory_conflicts
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and exists (
      select 1
        from public.memory_records r
       where r.workspace_id = memory_conflicts.workspace_id
         and r.id = memory_conflicts.memory_id
    )
  );

drop policy if exists memory_records_select_memory_writer on public.memory_records;
create policy memory_records_select_memory_writer on public.memory_records
  for select to nech_memory_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists memory_records_insert_memory_writer on public.memory_records;
create policy memory_records_insert_memory_writer on public.memory_records
  for insert to nech_memory_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists memory_records_update_memory_writer on public.memory_records;
create policy memory_records_update_memory_writer on public.memory_records
  for update to nech_memory_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists memory_records_delete_erasure_memory_writer on public.memory_records;
create policy memory_records_delete_erasure_memory_writer on public.memory_records
  for delete to nech_memory_writer
  using (
    scope = 'personal'
    and exists (
      select 1
        from public.participants p
       where p.workspace_id = memory_records.workspace_id
         and p.id = memory_records.owner_participant_id
         and p.revoked_at is not null
    )
  );

drop policy if exists memory_records_update_erasure_lock_memory_writer on public.memory_records;
create policy memory_records_update_erasure_lock_memory_writer on public.memory_records
  for update to nech_memory_writer
  using (
    scope = 'personal'
    and exists (
      select 1
        from public.participants p
       where p.workspace_id = memory_records.workspace_id
         and p.id = memory_records.owner_participant_id
         and p.revoked_at is not null
    )
  )
  with check (false);

drop policy if exists memory_versions_select_memory_writer on public.memory_versions;
create policy memory_versions_select_memory_writer on public.memory_versions
  for select to nech_memory_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists memory_versions_insert_memory_writer on public.memory_versions;
create policy memory_versions_insert_memory_writer on public.memory_versions
  for insert to nech_memory_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists memory_conflicts_select_memory_writer on public.memory_conflicts;
create policy memory_conflicts_select_memory_writer on public.memory_conflicts
  for select to nech_memory_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists memory_conflicts_insert_memory_writer on public.memory_conflicts;
create policy memory_conflicts_insert_memory_writer on public.memory_conflicts
  for insert to nech_memory_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists memory_conflicts_update_memory_writer on public.memory_conflicts;
create policy memory_conflicts_update_memory_writer on public.memory_conflicts
  for update to nech_memory_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists ai_usage_events_select_memory_writer on private.ai_usage_events;
create policy ai_usage_events_select_memory_writer on private.ai_usage_events
  for select to nech_memory_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists ai_usage_events_insert_memory_writer on private.ai_usage_events;
create policy ai_usage_events_insert_memory_writer on private.ai_usage_events
  for insert to nech_memory_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists participants_select_memory_writer on public.participants;
create policy participants_select_memory_writer on public.participants
  for select to nech_memory_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists participants_update_lock_memory_writer on public.participants;
create policy participants_update_lock_memory_writer on public.participants
  for update to nech_memory_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversations_select_memory_writer on public.conversations;
create policy conversations_select_memory_writer on public.conversations
  for select to nech_memory_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists conversations_update_lock_memory_writer on public.conversations;
create policy conversations_update_lock_memory_writer on public.conversations
  for update to nech_memory_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversation_members_select_memory_writer on public.conversation_members;
create policy conversation_members_select_memory_writer on public.conversation_members
  for select to nech_memory_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_update_lock_memory_writer on public.conversation_members;
create policy conversation_members_update_lock_memory_writer on public.conversation_members
  for update to nech_memory_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists messages_select_memory_writer on public.messages;
create policy messages_select_memory_writer on public.messages
  for select to nech_memory_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists messages_update_lock_memory_writer on public.messages;
create policy messages_update_lock_memory_writer on public.messages
  for update to nech_memory_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists knowledge_requests_select_memory_writer on public.knowledge_requests;
create policy knowledge_requests_select_memory_writer on public.knowledge_requests
  for select to nech_memory_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists knowledge_requests_update_lock_memory_writer on public.knowledge_requests;
create policy knowledge_requests_update_lock_memory_writer on public.knowledge_requests
  for update to nech_memory_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists artefacts_select_memory_writer on public.artefacts;
create policy artefacts_select_memory_writer on public.artefacts
  for select to nech_memory_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists artefact_versions_select_memory_writer on public.artefact_versions;
create policy artefact_versions_select_memory_writer on public.artefact_versions
  for select to nech_memory_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists handoff_memories_select_handoff_writer on public.handoff_memories;
create policy handoff_memories_select_handoff_writer on public.handoff_memories
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists handoff_memories_insert_handoff_writer on public.handoff_memories;
create policy handoff_memories_insert_handoff_writer on public.handoff_memories
  for insert to nech_handoff_writer
  with check (workspace_id = private.current_workspace_id());

revoke all on table public.memory_records from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on table public.memory_versions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on table public.memory_conflicts from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on table public.handoff_memories from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;
revoke all on table private.ai_usage_events from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer;

grant select (id, workspace_id, scope, conversation_id, owner_participant_id, anchor_id, kind, status, origin, current_version, title, summary, body, tags, knowledge_domains, replaces_memory_id, superseded_by_memory_id, confirmed_by_participant_id, confirmed_at, search_vector, created_at, updated_at, terminal_at) on table public.memory_records to nech_tenant;
grant select (workspace_id, memory_id, scope, anchor_id, kind, version, from_status, action, status, title, summary, body, tags, knowledge_domains, confirmed_by_participant_id, confirmed_at, author_participant_id, author_kind, change_reason, related_memory_id, created_at) on table public.memory_versions to nech_tenant;
grant select (id, workspace_id, memory_id, scope, anchor_id, kind, conflicting_memory_id, reason, claim, status, opened_version, opened_action, raised_by_participant_id, resolution_version, resolution_action, resolved_by_participant_id, resolution_note, created_at, resolved_at) on table public.memory_conflicts to nech_tenant;

grant select, insert, delete on table public.memory_records to nech_memory_writer;
grant update (status, current_version, title, summary, body, tags, knowledge_domains, superseded_by_memory_id, confirmed_by_participant_id, confirmed_at, updated_at, terminal_at) on table public.memory_records to nech_memory_writer;
grant select, insert on table public.memory_versions to nech_memory_writer;
grant select, insert on table public.memory_conflicts to nech_memory_writer;
grant update (status, resolution_version, resolution_action, resolved_by_participant_id, resolution_note, resolved_at) on table public.memory_conflicts to nech_memory_writer;
grant select, insert on table private.ai_usage_events to nech_memory_writer;

grant select (id, workspace_id, kind, revoked_at), update (revoked_at) on table public.participants to nech_memory_writer;
grant select (id, workspace_id, archived_at), update (updated_at) on table public.conversations to nech_memory_writer;
grant select (workspace_id, conversation_id, participant_id, revoked_at), update (revoked_at) on table public.conversation_members to nech_memory_writer;
grant select (id, workspace_id, conversation_id, revision_count, deleted_at), update (edited_at) on table public.messages to nech_memory_writer;
grant select (id, workspace_id, conversation_id), update (updated_at) on table public.knowledge_requests to nech_memory_writer;
grant select (id, workspace_id, conversation_id, restricted_to_participant_id, revoked_at) on table public.artefacts to nech_memory_writer;
grant select (id, workspace_id, conversation_id, artefact_id, version_number, filename, scan_status, storage_deleted_at, revoked_at) on table public.artefact_versions to nech_memory_writer;

grant select, insert on table public.handoff_memories to nech_handoff_writer;
