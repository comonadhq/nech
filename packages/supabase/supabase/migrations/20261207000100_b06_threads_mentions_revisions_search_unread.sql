do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_message_writer') then
    create role nech_message_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_message_writer from nech_runtime;
revoke nech_message_writer from nech_worker_runtime;
grant nech_message_writer to postgres with inherit true, set true;

grant usage on schema public to nech_message_writer;
grant usage on schema private to nech_message_writer;
grant usage on schema util to nech_message_writer, nech_auth_helper, nech_audit_writer;

create or replace function util.are_valid_live_message_blocks(p_blocks jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_key_count integer;
  v_text text;
begin
  if p_blocks is null or pg_catalog.jsonb_typeof(p_blocks) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_blocks) < 1 or pg_catalog.jsonb_array_length(p_blocks) > 64 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_blocks)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    select pg_catalog.count(*)::integer
      into v_key_count
      from pg_catalog.jsonb_object_keys(v_elem);

    if v_key_count <> 2 then
      return false;
    end if;

    if pg_catalog.jsonb_typeof(v_elem->'type') is distinct from 'string'
       or (v_elem->>'type') is distinct from 'text' then
      return false;
    end if;

    if pg_catalog.jsonb_typeof(v_elem->'text') is distinct from 'string' then
      return false;
    end if;

    v_text := v_elem->>'text';
    if v_text is null or pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 16000 then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function util.extract_message_blocks_text(p_blocks jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (
      select pg_catalog.string_agg(elem->>'text', ' ' order by ord)
        from pg_catalog.jsonb_array_elements(
          case
            when p_blocks is not null and pg_catalog.jsonb_typeof(p_blocks) = 'array' then p_blocks
            else '[]'::jsonb
          end
        ) with ordinality as items(elem, ord)
       where pg_catalog.jsonb_typeof(elem) = 'object'
         and elem->>'type' = 'text'
         and pg_catalog.jsonb_typeof(elem->'text') = 'string'
    ),
    ''
  )
$$;

create or replace function util.build_message_search_vectors(p_blocks jsonb)
returns pg_catalog.tsvector[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_chunk_bytes constant integer := 160000;
  v_full_text text;
  v_chunks pg_catalog.tsvector[] := '{}'::pg_catalog.tsvector[];
  v_group text := '';
  v_prev_text text := null;
  v_elem jsonb;
  v_text text;
begin
  if p_blocks is null or pg_catalog.jsonb_typeof(p_blocks) <> 'array' then
    return array[''::pg_catalog.tsvector];
  end if;

  v_full_text := util.extract_message_blocks_text(p_blocks);
  if v_full_text = '' then
    return array[''::pg_catalog.tsvector];
  end if;

  begin
    return array[pg_catalog.to_tsvector('english', v_full_text)];
  exception
    when program_limit_exceeded then
      null;
  end;

  for v_elem in
    select elem
      from pg_catalog.jsonb_array_elements(p_blocks) with ordinality as items(elem, ord)
     order by ord
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object'
       or (v_elem->>'type') is distinct from 'text'
       or pg_catalog.jsonb_typeof(v_elem->'text') is distinct from 'string' then
      continue;
    end if;

    v_text := v_elem->>'text';
    if v_text is null or v_text = '' then
      continue;
    end if;

    if v_group <> '' and pg_catalog.octet_length(v_group) + 1 + pg_catalog.octet_length(v_text) > v_chunk_bytes then
      v_chunks := pg_catalog.array_append(v_chunks, pg_catalog.to_tsvector('english', v_group));
      if v_prev_text is not null and pg_catalog.octet_length(v_prev_text) + 1 + pg_catalog.octet_length(v_text) <= v_chunk_bytes then
        v_group := v_prev_text || ' ' || v_text;
      else
        v_group := v_text;
      end if;
    elsif v_group = '' then
      v_group := v_text;
    else
      v_group := v_group || ' ' || v_text;
    end if;

    v_prev_text := v_text;
  end loop;

  if v_group <> '' then
    v_chunks := pg_catalog.array_append(v_chunks, pg_catalog.to_tsvector('english', v_group));
  end if;

  if pg_catalog.cardinality(v_chunks) = 0 then
    return array[''::pg_catalog.tsvector];
  end if;

  return v_chunks;
end;
$$;

create or replace function util.project_message_search_overflow(
  p_head tsvector,
  p_overflow tsvector[],
  p_query tsquery
)
returns pg_catalog.tsvector
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_lexemes text[];
  v_all pg_catalog.tsvector[];
  v_chunk pg_catalog.tsvector;
  v_matched text[];
  v_part pg_catalog.tsvector;
  v_projected pg_catalog.tsvector := ''::pg_catalog.tsvector;
  v_has_phrase boolean;
  v_gap_vec pg_catalog.tsvector;
  v_gap_tok text := '__nech_chunk_gap__';
begin
  if p_query is null then
    return ''::pg_catalog.tsvector;
  end if;

  select pg_catalog.array_agg(distinct pg_catalog.replace(pg_catalog.replace(m[1], '''''', ''''), '\\', '\'))
    into v_lexemes
    from pg_catalog.regexp_matches(p_query::text, '''((?:[^''\\]|\\.|'''')*)''', 'g') as m;

  if v_lexemes is null or pg_catalog.cardinality(v_lexemes) = 0 then
    return ''::pg_catalog.tsvector;
  end if;

  v_all := pg_catalog.array_prepend(coalesce(p_head, ''::pg_catalog.tsvector), coalesce(p_overflow, '{}'::pg_catalog.tsvector[]));
  v_has_phrase := pg_catalog.strpos(p_query::text, '<') > 0;

  if not v_has_phrase then
    select pg_catalog.array_agg(distinct u.lexeme)
      into v_matched
      from pg_catalog.unnest(v_all) as c(vec),
           pg_catalog.unnest(c.vec) as u
     where u.lexeme = any(v_lexemes);

    if v_matched is null or pg_catalog.cardinality(v_matched) = 0 then
      return ''::pg_catalog.tsvector;
    end if;
    return pg_catalog.array_to_tsvector(v_matched);
  end if;

  while v_gap_tok = any(v_lexemes) loop
    v_gap_tok := v_gap_tok || '_x';
  end loop;
  v_gap_vec := ('''' || v_gap_tok || ''':256')::pg_catalog.tsvector;

  foreach v_chunk in array v_all loop
    with matched as (
      select u.lexeme, u.positions
        from pg_catalog.unnest(v_chunk) as u
       where u.lexeme = any(v_lexemes)
    ),
    bounds as (
      select coalesce(min(p) - 1, 0) as shift
        from matched, pg_catalog.unnest(positions) as p
    )
    select coalesce(
      pg_catalog.string_agg(
        '''' || pg_catalog.replace(pg_catalog.replace(m.lexeme, '\', '\\'), '''', '''''') || ''''
          || case
               when m.positions is not null and pg_catalog.cardinality(m.positions) > 0
                 then ':' || (
                   select pg_catalog.string_agg((p - b.shift)::text, ',')
                     from pg_catalog.unnest(m.positions) as p
                 )
               else ''
             end,
        ' '
      )::pg_catalog.tsvector,
      ''::pg_catalog.tsvector
    )
      into v_part
      from matched m
      cross join bounds b;

    if v_part = ''::pg_catalog.tsvector then
      continue;
    end if;

    if v_projected = ''::pg_catalog.tsvector then
      v_projected := v_part;
    else
      v_projected := pg_catalog.ts_delete(
        pg_catalog.tsvector_concat(
          pg_catalog.tsvector_concat(v_projected, v_gap_vec),
          v_part
        ),
        v_gap_tok
      );
    end if;
  end loop;

  return v_projected;
end;
$$;

create or replace function util.maintain_message_search_vector()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_chunks pg_catalog.tsvector[];
begin
  if new.deleted_at is not null then
    new.search_vector := ''::pg_catalog.tsvector;
    new.search_vector_overflow := '{}'::pg_catalog.tsvector[];
  else
    v_chunks := util.build_message_search_vectors(new.blocks);
    new.search_vector := coalesce(v_chunks[1], ''::pg_catalog.tsvector);
    if pg_catalog.cardinality(v_chunks) > 1 then
      new.search_vector_overflow := v_chunks[2:pg_catalog.cardinality(v_chunks)];
    else
      new.search_vector_overflow := '{}'::pg_catalog.tsvector[];
    end if;
  end if;
  return new;
end;
$$;

alter table public.messages
  add column if not exists thread_root_message_id uuid,
  add column if not exists broadcast_to_channel boolean not null default false,
  add column if not exists revision_count integer not null default 0,
  add column if not exists edited_at timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_participant_id uuid,
  add column if not exists search_vector tsvector not null default ''::tsvector,
  add column if not exists search_vector_overflow tsvector[] not null default '{}'::tsvector[];

alter table public.messages
  add constraint messages_thread_root_fkey
  foreign key (workspace_id, conversation_id, thread_root_message_id)
  references public.messages (workspace_id, conversation_id, id)
  on delete restrict;

alter table public.messages
  add constraint messages_deleted_by_fkey
  foreign key (workspace_id, deleted_by_participant_id)
  references public.participants (workspace_id, id)
  on delete restrict;

alter table public.messages
  add constraint messages_thread_not_self_check
  check (thread_root_message_id is null or thread_root_message_id <> id);

alter table public.messages
  add constraint messages_broadcast_requires_thread_check
  check (not broadcast_to_channel or thread_root_message_id is not null);

alter table public.messages
  add constraint messages_revision_count_check
  check (revision_count >= 0);

alter table public.messages
  add constraint messages_edited_pair_check
  check ((revision_count = 0 and edited_at is null) or (revision_count >= 1 and edited_at is not null));

alter table public.messages
  add constraint messages_deleted_pair_check
  check ((deleted_at is null and deleted_by_participant_id is null) or (deleted_at is not null and deleted_by_participant_id is not null));

alter table public.messages
  add constraint messages_blocks_live_or_tombstone_check
  check (
    (deleted_at is null and util.are_valid_live_message_blocks(blocks))
    or (deleted_at is not null and blocks = '[]'::jsonb)
  );

update public.messages m
   set search_vector = coalesce(v.chunks[1], ''::pg_catalog.tsvector),
       search_vector_overflow = case
         when pg_catalog.cardinality(v.chunks) > 1
           then v.chunks[2:pg_catalog.cardinality(v.chunks)]
         else '{}'::pg_catalog.tsvector[]
       end
  from (
    select id, util.build_message_search_vectors(blocks) as chunks
      from public.messages
     where deleted_at is null
  ) v
 where m.id = v.id;

create index if not exists messages_workspace_conv_thread_seq_idx
  on public.messages (workspace_id, conversation_id, thread_root_message_id, sequence);

create index if not exists messages_search_vector_live_gin_idx
  on public.messages using gin (search_vector)
  where deleted_at is null;

create index if not exists messages_search_overflow_live_idx
  on public.messages (workspace_id, conversation_id)
  where deleted_at is null and pg_catalog.cardinality(search_vector_overflow) > 0;

alter table public.conversation_members
  add column if not exists last_read_sequence bigint not null default 0;

alter table public.conversation_members
  add constraint conversation_members_last_read_sequence_check
  check (last_read_sequence >= 0);

create table if not exists public.message_mentions (
  workspace_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  mentioned_participant_id uuid not null,
  created_at timestamptz not null default now(),
  constraint message_mentions_pkey primary key (workspace_id, message_id, mentioned_participant_id),
  constraint message_mentions_message_fkey foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint message_mentions_member_fkey foreign key (workspace_id, conversation_id, mentioned_participant_id) references public.conversation_members (workspace_id, conversation_id, participant_id) on delete restrict,
  constraint message_mentions_participant_fkey foreign key (workspace_id, mentioned_participant_id) references public.participants (workspace_id, id) on delete restrict
);

create index if not exists message_mentions_workspace_mentioned_conv_idx
  on public.message_mentions (workspace_id, mentioned_participant_id, conversation_id, message_id);

create table if not exists public.message_revisions (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  revision_number integer not null,
  previous_blocks jsonb not null,
  edited_by_participant_id uuid not null,
  created_at timestamptz not null default now(),
  constraint message_revisions_pkey primary key (id),
  constraint message_revisions_workspace_conv_message_rev_key unique (workspace_id, conversation_id, message_id, revision_number),
  constraint message_revisions_message_fkey foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint message_revisions_editor_fkey foreign key (workspace_id, edited_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint message_revisions_revision_number_check check (revision_number >= 1),
  constraint message_revisions_previous_blocks_check check (util.are_valid_live_message_blocks(previous_blocks))
);

create or replace function private.shares_conversation_with(
  p_workspace_id uuid,
  p_target_participant_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_target_participant_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_active_principal()
    and (
      exists (
        select 1
          from public.conversation_members self_cm
          join public.conversation_members other_cm
            on other_cm.workspace_id = self_cm.workspace_id
           and other_cm.conversation_id = self_cm.conversation_id
         where self_cm.workspace_id = p_workspace_id
           and self_cm.participant_id = private.current_participant_id()
           and self_cm.revoked_at is null
           and other_cm.participant_id = p_target_participant_id
           and other_cm.revoked_at is null
      )
      or exists (
        select 1
          from public.conversation_members self_cm
          join public.messages m
            on m.workspace_id = self_cm.workspace_id
           and m.conversation_id = self_cm.conversation_id
         where self_cm.workspace_id = p_workspace_id
           and self_cm.participant_id = private.current_participant_id()
           and self_cm.revoked_at is null
           and m.sender_participant_id = p_target_participant_id
           and m.deleted_at is null
      )
    )
$$;

create or replace function private.is_message_live(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_message_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_conversation_id is not null
    and p_message_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_conversation_member(p_workspace_id, p_conversation_id)
    and exists (
      select 1
        from public.messages m
       where m.workspace_id = p_workspace_id
         and m.conversation_id = p_conversation_id
         and m.id = p_message_id
         and m.deleted_at is null
    )
$$;

create or replace function private.guard_conversation_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_info record;
begin
  if current_user = 'nech_message_writer' then
    if new.id is distinct from old.id
       or new.workspace_id is distinct from old.workspace_id
       or new.kind is distinct from old.kind
       or new.dm_pair_key is distinct from old.dm_pair_key
       or new.archived_at is distinct from old.archived_at
       or new.created_by_participant_id is distinct from old.created_by_participant_id
       or new.created_at is distinct from old.created_at then
      raise exception 'message writer can only advance conversation sequence' using errcode = '42501';
    end if;

    if new.last_sequence is distinct from old.last_sequence + 1 then
      raise exception 'conversation sequence must increment by 1' using errcode = '23514';
    end if;

    return new;
  end if;

  if current_user <> 'nech_tenant' then
    return new;
  end if;

  if new.last_sequence is distinct from old.last_sequence then
    raise exception 'conversation sequence must be allocated via append_message_in_tx' using errcode = '42501';
  end if;

  select info.kind, info.archived_at, info.channel_slug
    into v_info
    from private.read_conversation_guard_info(old.workspace_id, old.id) info;

  if new.archived_at is distinct from old.archived_at then
    if old.kind not in ('public_channel', 'private_channel')
       or not private.can_manage_channel(old.workspace_id, old.id) then
      raise exception 'unauthorized channel archive mutation' using errcode = '42501';
    end if;

    if v_info.channel_slug = 'general' then
      raise exception 'cannot archive default general channel' using errcode = '42501';
    end if;

    if old.archived_at is not null and new.archived_at is distinct from old.archived_at then
      raise exception 'archived_at cannot be modified after archive' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.guard_conversation_member_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_info record;
  v_target record;
  v_caller_id uuid := private.current_participant_id();
  v_is_manager boolean;
  v_conv_last_sequence bigint;
begin
  if current_user = 'nech_message_writer' then
    if new.workspace_id is distinct from old.workspace_id
       or new.conversation_id is distinct from old.conversation_id
       or new.participant_id is distinct from old.participant_id
       or new.role is distinct from old.role
       or new.revoked_at is distinct from old.revoked_at
       or new.removal_reason is distinct from old.removal_reason
       or new.created_at is distinct from old.created_at then
      raise exception 'message writer can only advance last_read_sequence' using errcode = '42501';
    end if;

    if old.revoked_at is not null or new.last_read_sequence < old.last_read_sequence then
      raise exception 'invalid monotonic read cursor transition' using errcode = '23514';
    end if;

    select c.last_sequence
      into v_conv_last_sequence
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id;

    if not found or new.last_read_sequence > v_conv_last_sequence then
      raise exception 'last_read_sequence cannot exceed conversation last_sequence' using errcode = '23514';
    end if;

    return new;
  end if;

  if current_user <> 'nech_tenant' then
    return new;
  end if;

  if new.last_read_sequence is distinct from old.last_read_sequence then
    raise exception 'last_read_sequence must be updated via mark_conversation_read_in_tx' using errcode = '42501';
  end if;

  select info.kind, info.archived_at, info.channel_slug
    into v_info
    from private.read_conversation_guard_info(old.workspace_id, old.conversation_id) info;

  if not found or v_info.archived_at is not null or v_info.kind = 'dm' then
    raise exception 'unauthorized conversation member update' using errcode = '42501';
  end if;

  select target.kind, target.revoked_at
    into v_target
    from private.read_participant_guard_info(old.workspace_id, old.participant_id) target;

  if not found then
    raise exception 'target workspace participant not found' using errcode = '42501';
  end if;

  if v_target.kind = 'external_contact' and new.role <> 'guest' then
    raise exception 'external contact role must remain guest' using errcode = '42501';
  end if;

  if old.revoked_at is not null and new.revoked_at is null then
    if v_target.revoked_at is not null then
      raise exception 'cannot reinstate revoked workspace participant' using errcode = '42501';
    end if;
    if v_info.kind = 'group_dm' and v_target.kind not in ('human', 'agent', 'service') then
      raise exception 'external contact cannot join group_dm' using errcode = '42501';
    end if;
  end if;

  if v_info.kind in ('public_channel', 'private_channel') then
    v_is_manager := private.can_manage_channel(old.workspace_id, old.conversation_id);

    if new.role is distinct from old.role and not v_is_manager then
      raise exception 'unauthorized member role update' using errcode = '42501';
    end if;

    if old.role = 'owner'
       and old.revoked_at is null
       and v_target.revoked_at is null
       and (new.revoked_at is not null or new.role <> 'owner')
       and private.count_active_channel_owners(old.workspace_id, old.conversation_id) <= 1 then
      raise exception 'cannot leave or demote sole active channel owner' using errcode = '42501';
    end if;

    if old.revoked_at is not null and new.revoked_at is null then
      if not v_is_manager then
        if old.participant_id is distinct from v_caller_id
           or old.removal_reason is distinct from 'voluntary_leave'
           or not private.can_join_public_channel(old.workspace_id, old.conversation_id) then
          raise exception 'admin-removed member cannot self-rejoin' using errcode = '42501';
        end if;
      end if;
    end if;

    if old.revoked_at is not null and new.revoked_at is not null then
      if not v_is_manager or new.removal_reason is distinct from old.removal_reason then
        raise exception 'cannot mutate revoked conversation membership' using errcode = '42501';
      end if;
    end if;

    if old.revoked_at is null and new.revoked_at is not null then
      if not v_is_manager and (old.participant_id is distinct from v_caller_id or new.removal_reason is distinct from 'voluntary_leave') then
        raise exception 'member can only voluntarily leave self' using errcode = '42501';
      end if;
    end if;

    return new;
  end if;

  if v_info.kind = 'group_dm' then
    if new.role is distinct from old.role then
      raise exception 'group_dm role cannot change' using errcode = '42501';
    end if;
    if old.revoked_at is not null and new.revoked_at is not null then
      raise exception 'cannot mutate revoked group_dm membership' using errcode = '42501';
    end if;
    if old.revoked_at is null and new.revoked_at is not null then
      if old.participant_id is distinct from v_caller_id or new.removal_reason is distinct from 'voluntary_leave' then
        raise exception 'group_dm supports voluntary self-leave only' using errcode = '42501';
      end if;
    end if;
    if old.revoked_at is not null and new.revoked_at is null then
      if old.participant_id = v_caller_id or not private.is_conversation_member(old.workspace_id, old.conversation_id) then
        raise exception 'only active group_dm members can re-add a departed member' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;

  raise exception 'unauthorized conversation member update' using errcode = '42501';
end;
$$;

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'nech_message_writer' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.sender_participant_id is distinct from old.sender_participant_id
     or new.sequence is distinct from old.sequence
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.thread_root_message_id is distinct from old.thread_root_message_id
     or new.broadcast_to_channel is distinct from old.broadcast_to_channel
     or new.posted_at is distinct from old.posted_at then
    raise exception 'immutable message envelope column cannot change' using errcode = '42501';
  end if;

  if old.deleted_at is not null then
    raise exception 'soft-deleted message tombstone is immutable' using errcode = '42501';
  end if;

  if new.deleted_at is null then
    if new.deleted_by_participant_id is not null then
      raise exception 'deleted_by_participant_id must be null on live message' using errcode = '23514';
    end if;
    if not util.are_valid_live_message_blocks(new.blocks) then
      raise exception 'invalid live message blocks' using errcode = '23514';
    end if;
    if new.blocks is distinct from old.blocks then
      if new.revision_count <> old.revision_count + 1 or new.edited_at is null then
        raise exception 'body edit must increment revision_count by 1 and set edited_at' using errcode = '23514';
      end if;
    else
      if new.revision_count <> old.revision_count or new.edited_at is distinct from old.edited_at then
        raise exception 'no-op body edit cannot increment revision_count' using errcode = '23514';
      end if;
    end if;
  else
    if new.deleted_by_participant_id is null
       or new.blocks <> '[]'::jsonb
       or new.revision_count <> old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'invalid soft-delete message transition' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.prevent_message_revision_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'message_revisions is append-only' using errcode = '42501';
end;
$$;

create or replace function private.record_message_mutation_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.deleted_at is null
     and new.deleted_at is null
     and new.revision_count = old.revision_count + 1 then
    insert into public.message_revisions (
      workspace_id,
      conversation_id,
      message_id,
      revision_number,
      previous_blocks,
      edited_by_participant_id
    ) values (
      new.workspace_id,
      new.conversation_id,
      new.id,
      new.revision_count,
      old.blocks,
      new.sender_participant_id
    );

    insert into public.audit_events (
      workspace_id,
      actor_participant_id,
      event_type,
      entity_type,
      entity_id,
      metadata
    ) values (
      new.workspace_id,
      new.sender_participant_id,
      'message.edited',
      'message',
      new.id,
      pg_catalog.jsonb_build_object(
        'conversation_id', new.conversation_id,
        'sequence', new.sequence,
        'revision_number', new.revision_count
      )
    );
  elsif old.deleted_at is null and new.deleted_at is not null then
    insert into public.audit_events (
      workspace_id,
      actor_participant_id,
      event_type,
      entity_type,
      entity_id,
      metadata
    ) values (
      new.workspace_id,
      new.deleted_by_participant_id,
      'message.deleted',
      'message',
      new.id,
      pg_catalog.jsonb_build_object(
        'conversation_id', new.conversation_id,
        'sequence', new.sequence
      )
    );
  end if;

  return new;
end;
$$;

create or replace function private.guard_inbox_item_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user <> 'nech_message_writer' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.message_id is distinct from old.message_id
     or new.recipient_participant_id is distinct from old.recipient_participant_id
     or new.created_at is distinct from old.created_at then
    raise exception 'inbox_items immutable column cannot change' using errcode = '42501';
  end if;

  if old.read_at is not null or new.read_at is null then
    raise exception 'inbox_items read_at is write-once' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.verify_read_cursor_inbox_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.last_read_sequence > old.last_read_sequence then
    if exists (
      select 1
        from public.inbox_items ii
        join public.messages m
          on m.workspace_id = ii.workspace_id
         and m.conversation_id = ii.conversation_id
         and m.id = ii.message_id
       where ii.workspace_id = new.workspace_id
         and ii.conversation_id = new.conversation_id
         and ii.recipient_participant_id = new.participant_id
         and ii.read_at is null
         and m.sequence <= new.last_read_sequence
    ) then
      raise exception 'unread inbox_items remain at or below last_read_sequence' using errcode = '23514';
    end if;
  end if;

  return null;
end;
$$;

create or replace function private.append_message_in_tx(
  p_conversation_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[],
  p_webhook_provider text,
  p_webhook_connection_id uuid,
  p_webhook_event_id text
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer,
  replayed boolean,
  thread_root_message_id uuid,
  broadcast_to_channel boolean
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
  v_mention_ids uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_claim_outcome text;
  v_existing record;
  v_root record;
  v_target_id uuid;
  v_target_ok boolean;
  v_next_sequence bigint;
  v_new_message_id uuid;
  v_posted_at timestamptz;
  v_inbox_count integer := 0;
  v_new_outbox_id uuid;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_idempotency_key is null
     or p_payload_hash is null
     or p_broadcast_to_channel is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  if not util.are_valid_live_message_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  if p_mention_participant_ids is not null then
    if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
      into v_mention_ids
      from pg_catalog.unnest(p_mention_participant_ids) as pid;
    if coalesce(pg_catalog.array_length(v_mention_ids, 1), 0) > 50 then
      return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' or coalesce(pg_catalog.array_length(v_mention_ids, 1), 0) > 0 then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or ct.participant_id = any(v_mention_ids)
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
      || v_mention_ids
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key, c.last_sequence
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if p_broadcast_to_channel then
    if p_thread_root_message_id is null or v_conv.kind not in ('public_channel', 'private_channel') then
      return query select 'invalid_broadcast'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  select
    m.id,
    m.sequence,
    m.payload_hash,
    m.posted_at,
    m.thread_root_message_id,
    m.broadcast_to_channel
    into v_existing
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.sender_participant_id = v_caller_id
     and m.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if p_webhook_event_id is not null or v_existing.payload_hash <> p_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.sequence,
        v_existing.posted_at,
        null::uuid,
        0,
        true,
        v_existing.thread_root_message_id,
        v_existing.broadcast_to_channel;
    return;
  end if;

  if p_thread_root_message_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_thread_root_message_id
     for share;

    if not found then
      return query select 'invalid_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    if v_root.thread_root_message_id is not null then
      return query select 'nested_thread_forbidden'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    if v_root.deleted_at is not null then
      return query select 'deleted_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  foreach v_target_id in array v_mention_ids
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
                and ct.revoked_at is null
           )
         )
    ) into v_target_ok;

    if not v_target_ok then
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end loop;

  if p_webhook_event_id is not null then
    if v_principal_kind <> 'machine' or v_connection_id is distinct from p_webhook_connection_id then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;

    v_claim_outcome := private.claim_webhook_event(
      v_workspace_id,
      p_webhook_connection_id,
      p_webhook_provider,
      p_webhook_event_id,
      p_conversation_id
    );

    if v_claim_outcome = 'duplicate' then
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    if v_claim_outcome <> 'claimed' then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  update public.conversations c
     set last_sequence = c.last_sequence + 1,
         updated_at = now()
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
  returning c.last_sequence into v_next_sequence;

  v_new_message_id := pg_catalog.gen_random_uuid();
  v_posted_at := now();

  insert into public.messages (
    id,
    workspace_id,
    conversation_id,
    sender_participant_id,
    sequence,
    idempotency_key,
    payload_hash,
    blocks,
    posted_at,
    thread_root_message_id,
    broadcast_to_channel,
    revision_count,
    edited_at,
    deleted_at,
    deleted_by_participant_id
  ) values (
    v_new_message_id,
    v_workspace_id,
    p_conversation_id,
    v_caller_id,
    v_next_sequence,
    p_idempotency_key,
    p_payload_hash,
    p_blocks,
    v_posted_at,
    p_thread_root_message_id,
    p_broadcast_to_channel,
    0,
    null,
    null,
    null
  );

  if coalesce(pg_catalog.array_length(v_mention_ids, 1), 0) > 0 then
    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id
    )
    select
      v_workspace_id,
      p_conversation_id,
      v_new_message_id,
      pid
      from pg_catalog.unnest(v_mention_ids) as pid;
  end if;

  insert into public.inbox_items (
    workspace_id,
    conversation_id,
    message_id,
    recipient_participant_id
  )
  select
    v_workspace_id,
    p_conversation_id,
    v_new_message_id,
    cm.participant_id
    from public.conversation_members cm
    join public.participants p
      on p.workspace_id = cm.workspace_id
     and p.id = cm.participant_id
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
     and p.revoked_at is null
     and cm.participant_id <> v_caller_id
     and (
       p.kind <> 'external_contact'
       or exists (
         select 1
           from public.contacts ct
          where ct.workspace_id = p.workspace_id
            and ct.participant_id = p.id
            and ct.revoked_at is null
       )
     );

  get diagnostics v_inbox_count = row_count;

  v_new_outbox_id := pg_catalog.gen_random_uuid();
  insert into public.outbox_events (
    id,
    workspace_id,
    conversation_id,
    message_id,
    event_type,
    status
  ) values (
    v_new_outbox_id,
    v_workspace_id,
    p_conversation_id,
    v_new_message_id,
    'message.appended',
    'pending'
  );

  return query
    select
      'ok'::text,
      v_new_message_id,
      v_next_sequence,
      v_posted_at,
      v_new_outbox_id,
      v_inbox_count,
      false,
      p_thread_root_message_id,
      p_broadcast_to_channel;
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
  sender_participant_id uuid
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
  v_existing_mentions uuid[] := '{}'::uuid[];
  v_added_mentions uuid[] := '{}'::uuid[];
  v_removed_mentions uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_msg record;
  v_target_id uuid;
  v_target_ok boolean;
  v_next_revision integer;
  v_next_edited_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null
     or p_replace_mentions is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if not util.are_valid_live_message_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if p_expected_revision is not null and p_expected_revision < 0 then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if p_replace_mentions then
    if p_mention_participant_ids is not null then
      if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
        return;
      end if;
      select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
        into v_requested_mentions
        from pg_catalog.unnest(p_mention_participant_ids) as pid;
      if coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 50 then
        return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
        return;
      end if;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact'
     or (p_replace_mentions and coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 0) then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or (p_replace_mentions and ct.participant_id = any(v_requested_mentions))
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
      return;
    end if;
  end if;

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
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
   for no key update;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if p_expected_revision is not null and v_msg.revision_count <> p_expected_revision then
    return query select 'stale_revision'::text, null::uuid, null::bigint, v_msg.revision_count, v_msg.edited_at, v_msg.posted_at, v_msg.thread_root_message_id, v_msg.broadcast_to_channel, v_msg.sender_participant_id;
    return;
  end if;

  if p_replace_mentions then
    select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id::text asc), '{}'::uuid[])
      into v_existing_mentions
      from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id;

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_added_mentions
      from pg_catalog.unnest(v_requested_mentions) as pid
     where not (pid = any(v_existing_mentions));

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_removed_mentions
      from pg_catalog.unnest(v_existing_mentions) as pid
     where not (pid = any(v_requested_mentions));

    foreach v_target_id in array v_added_mentions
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
                  and ct.revoked_at is null
             )
           )
      ) into v_target_ok;

      if not v_target_ok then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
        return;
      end if;
    end loop;

    if coalesce(pg_catalog.array_length(v_removed_mentions, 1), 0) > 0 then
      delete from public.message_mentions mm
       where mm.workspace_id = v_workspace_id
         and mm.conversation_id = p_conversation_id
         and mm.message_id = p_message_id
         and mm.mentioned_participant_id = any(v_removed_mentions);
    end if;

    if coalesce(pg_catalog.array_length(v_added_mentions, 1), 0) > 0 then
      insert into public.message_mentions (
        workspace_id,
        conversation_id,
        message_id,
        mentioned_participant_id
      )
      select
        v_workspace_id,
        p_conversation_id,
        p_message_id,
        pid
        from pg_catalog.unnest(v_added_mentions) as pid;
    end if;
  end if;

  if v_msg.blocks is distinct from p_blocks then
    v_next_revision := v_msg.revision_count + 1;
    v_next_edited_at := now();

    update public.messages m
       set blocks = p_blocks,
           revision_count = v_next_revision,
           edited_at = v_next_edited_at
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id;
  else
    v_next_revision := v_msg.revision_count;
    v_next_edited_at := v_msg.edited_at;
  end if;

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
      v_msg.sender_participant_id;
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
    m.deleted_at,
    m.deleted_by_participant_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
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

grant create on schema private to nech_auth_helper, nech_audit_writer, nech_message_writer;

alter function private.shares_conversation_with(uuid, uuid) owner to nech_auth_helper;
alter function private.is_message_live(uuid, uuid, uuid) owner to nech_auth_helper;
alter function private.verify_read_cursor_inbox_sync() owner to nech_auth_helper;
alter function private.prevent_message_revision_mutation() owner to nech_audit_writer;
alter function private.record_message_mutation_audit() owner to nech_audit_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text) owner to nech_message_writer;
alter function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) owner to nech_message_writer;
alter function private.delete_message_in_tx(uuid, uuid) owner to nech_message_writer;
alter function private.mark_conversation_read_in_tx(uuid, bigint) owner to nech_message_writer;

revoke create on schema private from nech_auth_helper, nech_audit_writer, nech_message_writer;

revoke all on function util.are_valid_live_message_blocks(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_bootstrap_writer;
revoke all on function util.extract_message_blocks_text(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function util.build_message_search_vectors(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function util.project_message_search_overflow(tsvector, tsvector[], tsquery) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function util.maintain_message_search_vector() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;

revoke all on function private.shares_conversation_with(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.is_message_live(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.guard_conversation_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.guard_conversation_member_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.guard_message_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.guard_inbox_item_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.verify_read_cursor_inbox_sync() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.prevent_message_revision_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.record_message_mutation_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.lookup_idempotent_message(uuid, uuid, text) from nech_tenant;
revoke all on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.delete_message_in_tx(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.mark_conversation_read_in_tx(uuid, bigint) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;

grant execute on function util.are_valid_live_message_blocks(jsonb) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer;
grant execute on function util.extract_message_blocks_text(jsonb) to nech_tenant, nech_auth_helper, nech_message_writer;
grant execute on function util.build_message_search_vectors(jsonb) to nech_tenant, nech_auth_helper, nech_message_writer;
grant execute on function util.project_message_search_overflow(tsvector, tsvector[], tsquery) to nech_tenant, nech_auth_helper, nech_message_writer;
grant execute on function private.read_uuid_claim(text) to nech_message_writer;
grant execute on function private.current_workspace_id() to nech_message_writer;
grant execute on function private.current_participant_id() to nech_message_writer;
grant execute on function private.current_user_id() to nech_message_writer;
grant execute on function private.current_credential_id() to nech_message_writer;
grant execute on function private.current_connection_id() to nech_message_writer;
grant execute on function private.current_contact_id() to nech_message_writer;
grant execute on function private.current_principal_kind() to nech_message_writer;
grant execute on function private.is_active_principal() to nech_message_writer;
grant execute on function private.has_scope(text) to nech_message_writer;
grant execute on function private.is_workspace_admin() to nech_message_writer;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_message_writer;
grant execute on function private.is_conversation_open(uuid, uuid) to nech_message_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_message_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_message_writer;
grant execute on function private.lock_active_contact(uuid, uuid) to nech_message_writer;
grant execute on function private.claim_webhook_event(uuid, uuid, text, text, uuid) to nech_message_writer;
grant execute on function private.shares_conversation_with(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.is_message_live(uuid, uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text) to nech_tenant;
grant execute on function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) to nech_tenant;
grant execute on function private.delete_message_in_tx(uuid, uuid) to nech_tenant;
grant execute on function private.mark_conversation_read_in_tx(uuid, bigint) to nech_tenant;

drop trigger if exists messages_maintain_search_vector on public.messages;
create trigger messages_maintain_search_vector before insert or update of blocks, deleted_at on public.messages for each row execute function util.maintain_message_search_vector();

drop trigger if exists messages_guard_update on public.messages;
create trigger messages_guard_update before update on public.messages for each row execute function private.guard_message_update();

drop trigger if exists messages_record_mutation_audit on public.messages;
create trigger messages_record_mutation_audit after update on public.messages for each row execute function private.record_message_mutation_audit();

drop trigger if exists message_revisions_prevent_mutation on public.message_revisions;
create trigger message_revisions_prevent_mutation before update or delete on public.message_revisions for each row execute function private.prevent_message_revision_mutation();

drop trigger if exists inbox_items_guard_update on public.inbox_items;
create trigger inbox_items_guard_update before update on public.inbox_items for each row execute function private.guard_inbox_item_update();

drop trigger if exists conversation_members_verify_inbox_read_sync on public.conversation_members;
create constraint trigger conversation_members_verify_inbox_read_sync after update of last_read_sequence on public.conversation_members deferrable initially deferred for each row execute function private.verify_read_cursor_inbox_sync();

alter table public.message_mentions enable row level security;
alter table public.message_mentions force row level security;
alter table public.message_revisions enable row level security;
alter table public.message_revisions force row level security;

drop policy if exists conversations_update_sequence_member on public.conversations;
drop policy if exists messages_insert_member on public.messages;
drop policy if exists inbox_items_insert_member on public.inbox_items;
drop policy if exists outbox_events_insert_member on public.outbox_events;

drop policy if exists conversation_members_insert_authorized on public.conversation_members;
create policy conversation_members_insert_authorized on public.conversation_members
  for insert to nech_tenant
  with check (
    private.can_insert_conversation_member(workspace_id, conversation_id, participant_id, role)
    and revoked_at is null
    and removal_reason is null
    and last_read_sequence = 0
  );

drop policy if exists inbox_items_select_recipient on public.inbox_items;
create policy inbox_items_select_recipient on public.inbox_items
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and private.has_scope('messages:read')
    and recipient_participant_id = private.current_participant_id()
    and private.is_conversation_member(workspace_id, conversation_id)
  );

drop policy if exists message_mentions_select_member on public.message_mentions;
create policy message_mentions_select_member on public.message_mentions
  for select to nech_tenant
  using (
    private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('messages:read')
    and private.is_message_live(workspace_id, conversation_id, message_id)
  );

drop policy if exists message_revisions_select_member on public.message_revisions;
create policy message_revisions_select_member on public.message_revisions
  for select to nech_tenant
  using (
    private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('messages:read')
    and private.is_message_live(workspace_id, conversation_id, message_id)
  );

drop policy if exists message_revisions_insert_writer on public.message_revisions;
create policy message_revisions_insert_writer on public.message_revisions
  for insert to nech_audit_writer
  with check (true);

drop policy if exists inbox_items_select_auth_helper on public.inbox_items;
create policy inbox_items_select_auth_helper on public.inbox_items
  for select to nech_auth_helper
  using (true);

drop policy if exists participants_select_message_writer on public.participants;
create policy participants_select_message_writer on public.participants
  for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists participants_lock_message_writer on public.participants;
create policy participants_lock_message_writer on public.participants
  for update to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists contacts_select_message_writer on public.contacts;
create policy contacts_select_message_writer on public.contacts
  for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists contacts_lock_message_writer on public.contacts;
create policy contacts_lock_message_writer on public.contacts
  for update to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversations_select_message_writer on public.conversations;
create policy conversations_select_message_writer on public.conversations
  for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversations_update_message_writer on public.conversations;
create policy conversations_update_message_writer on public.conversations
  for update to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_select_message_writer on public.conversation_members;
create policy conversation_members_select_message_writer on public.conversation_members
  for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_update_message_writer on public.conversation_members;
create policy conversation_members_update_message_writer on public.conversation_members
  for update to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists messages_select_message_writer on public.messages;
create policy messages_select_message_writer on public.messages
  for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists messages_insert_message_writer on public.messages;
create policy messages_insert_message_writer on public.messages
  for insert to nech_message_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists messages_update_message_writer on public.messages;
create policy messages_update_message_writer on public.messages
  for update to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists message_mentions_select_message_writer on public.message_mentions;
create policy message_mentions_select_message_writer on public.message_mentions
  for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists message_mentions_insert_message_writer on public.message_mentions;
create policy message_mentions_insert_message_writer on public.message_mentions
  for insert to nech_message_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists message_mentions_delete_message_writer on public.message_mentions;
create policy message_mentions_delete_message_writer on public.message_mentions
  for delete to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists inbox_items_select_message_writer on public.inbox_items;
create policy inbox_items_select_message_writer on public.inbox_items
  for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists inbox_items_insert_message_writer on public.inbox_items;
create policy inbox_items_insert_message_writer on public.inbox_items
  for insert to nech_message_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists inbox_items_update_message_writer on public.inbox_items;
create policy inbox_items_update_message_writer on public.inbox_items
  for update to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists outbox_events_insert_message_writer on public.outbox_events;
create policy outbox_events_insert_message_writer on public.outbox_events
  for insert to nech_message_writer
  with check (workspace_id = private.current_workspace_id());

revoke all on table public.message_mentions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on table public.message_revisions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;

revoke update (last_sequence) on table public.conversations from nech_tenant;
revoke select, insert on table public.messages from nech_tenant;
revoke insert on table public.inbox_items from nech_tenant;
revoke insert on table public.outbox_events from nech_tenant;

grant select (id, workspace_id, conversation_id, sender_participant_id, sequence, blocks, posted_at, thread_root_message_id, broadcast_to_channel, revision_count, edited_at, deleted_at, deleted_by_participant_id, search_vector, search_vector_overflow) on table public.messages to nech_tenant;
grant select on table public.message_mentions to nech_tenant;
grant select on table public.message_revisions to nech_tenant;

grant insert on table public.message_revisions to nech_audit_writer;

grant select (deleted_at) on table public.messages to nech_auth_helper;
grant select on table public.inbox_items to nech_auth_helper;

grant select, update (revoked_at) on table public.participants to nech_message_writer;
grant select, update (revoked_at) on table public.contacts to nech_message_writer;
grant select, update (last_sequence, updated_at) on table public.conversations to nech_message_writer;
grant select, update (last_read_sequence, updated_at) on table public.conversation_members to nech_message_writer;
grant select, insert, update (blocks, revision_count, edited_at, deleted_at, deleted_by_participant_id) on table public.messages to nech_message_writer;
grant select, insert, delete on table public.message_mentions to nech_message_writer;
grant select, insert, update (read_at) on table public.inbox_items to nech_message_writer;
grant insert on table public.outbox_events to nech_message_writer;
