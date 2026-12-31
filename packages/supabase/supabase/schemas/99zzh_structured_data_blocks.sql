set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table private.pending_answers, public.messages in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

create or replace function util.is_valid_data_block(p_elem jsonb)
returns boolean
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v_title text := p_elem->>'title';
  v_pending jsonb[] := array[p_elem->'data'];
  v_next jsonb[];
  v_node jsonb;
  v_child record;
  v_count integer := 0;
  v_bytes integer := 0;
  v_number double precision;
  v_scalar text;
begin
  if pg_catalog.jsonb_typeof(p_elem) <> 'object'
     or p_elem->>'type' is distinct from 'data'
     or pg_catalog.jsonb_typeof(p_elem->'data') is distinct from 'object'
     or p_elem->'data' = '{}'::jsonb
     or p_elem - array['type','title','schema','data'] <> '{}'::jsonb
     or (p_elem ? 'schema' and (pg_catalog.jsonb_typeof(p_elem->'schema') <> 'string'
       or (p_elem->>'schema') collate "C" !~ '^[a-z][a-z0-9._-]{0,63}$'))
     or (p_elem ? 'title' and (pg_catalog.jsonb_typeof(p_elem->'title') <> 'string'
       or pg_catalog.char_length(v_title) not between 1 and 120
       or v_title ~ U&'[\0001-\001F\007F-\009F\00AD\0600-\0605\061C\06DD\070F\0890-\0891\08E2\180E\200B-\200F\202A-\202E\2060-\2064\2066-\206F\FEFF\FFF9-\FFFB\+0110BD\+0110CD\+013430-\+01343F\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0001\+0E0020-\+0E007F]'
       or v_title <> pg_catalog.btrim(v_title,U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'))) then
    return false;
  end if;

  for level in 1..6 loop
    v_next := '{}'::jsonb[];
    foreach v_node in array v_pending loop
      v_bytes := v_bytes + 2;
      if v_node in ('[]'::jsonb, '{}'::jsonb) then continue; end if;
      v_bytes := v_bytes - 1;
      for v_child in
        select key, value from pg_catalog.jsonb_each(case when pg_catalog.jsonb_typeof(v_node) = 'object' then v_node else '{}'::jsonb end)
        union all
        select null, value from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(v_node) = 'array' then v_node else '[]'::jsonb end)
      loop
        v_count := v_count + 1;
        if v_count > 200 or v_child.key in ('__proto__','constructor','prototype') then return false; end if;
        v_bytes := v_bytes + 1 + coalesce(pg_catalog.octet_length(pg_catalog.to_jsonb(v_child.key)::text) + 1, 0);
        if pg_catalog.jsonb_typeof(v_child.value) in ('object','array') then
          v_next := pg_catalog.array_append(v_next, v_child.value);
        else
          v_scalar := v_child.value::text;
          if pg_catalog.jsonb_typeof(v_child.value) = 'number' then
            v_number := v_scalar::double precision;
            v_scalar := case when pg_catalog.abs(v_number) >= 1e21 or (v_number <> 0 and pg_catalog.abs(v_number) < 1e-6)
              then pg_catalog.replace(v_number::text, 'e-0', 'e-')
              else pg_catalog.trim_scale(v_number::text::numeric)::text end;
          end if;
          v_bytes := v_bytes + pg_catalog.octet_length(v_scalar);
        end if;
        if v_bytes > 16384 then return false; end if;
      end loop;
    end loop;
    if v_next = '{}'::jsonb[] then return v_bytes <= 16384; end if;
    v_pending := v_next;
  end loop;
  return false;
exception when numeric_value_out_of_range then return false;
end;
$$;

revoke all on function util.is_valid_data_block(jsonb) from public, anon, authenticated, service_role;
grant execute on function util.is_valid_data_block(jsonb) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_request_writer, nech_handoff_writer, nech_compliance_writer, nech_knowledge_writer;

create or replace function util.are_valid_client_text_blocks(p_blocks jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_key_count integer;
  v_text text;
  v_data_count integer := 0;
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

    if v_elem->>'type' = 'data' then
      v_data_count := v_data_count + 1;
      if v_data_count > 8 or not util.is_valid_data_block(v_elem) then return false; end if;
      continue;
    end if;

    select pg_catalog.count(*)::integer
      into v_key_count
      from pg_catalog.jsonb_object_keys(v_elem);

    if v_key_count <> 2
       or pg_catalog.jsonb_typeof(v_elem->'type') is distinct from 'string'
       or (v_elem->>'type') is distinct from 'text'
       or pg_catalog.jsonb_typeof(v_elem->'text') is distinct from 'string' then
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
  v_text_count integer := 0;
  v_data_count integer := 0;
  v_ref_count integer := 0;
  v_seen_ref boolean := false;
begin
  if p_blocks is null or pg_catalog.jsonb_typeof(p_blocks) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_blocks) < 1 or pg_catalog.jsonb_array_length(p_blocks) > 74 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_blocks)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    if pg_catalog.jsonb_typeof(v_elem->'type') is distinct from 'string' then
      return false;
    end if;

    if (v_elem->>'type') = 'text' then
      if v_seen_ref then
        return false;
      end if;

      select pg_catalog.count(*)::integer
        into v_key_count
        from pg_catalog.jsonb_object_keys(v_elem);

      if v_key_count <> 2 or pg_catalog.jsonb_typeof(v_elem->'text') is distinct from 'string' then
        return false;
      end if;

      v_text := v_elem->>'text';
      if v_text is null or pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 16000 then
        return false;
      end if;

      v_text_count := v_text_count + 1;
      if v_text_count > 64 then
        return false;
      end if;
    elsif v_elem->>'type' = 'data' then
      v_data_count := v_data_count + 1;
      if v_seen_ref or v_data_count > 8 or pg_catalog.jsonb_array_length(p_blocks) > 64
         or not util.is_valid_data_block(v_elem) then return false; end if;
    elsif (v_elem->>'type') = 'artefact_ref' then
      if not util.is_valid_artefact_ref_block(v_elem) then
        return false;
      end if;
      v_seen_ref := true;
      v_ref_count := v_ref_count + 1;
      if v_ref_count > 10 then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;

  return v_data_count + v_text_count + v_ref_count >= 1;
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
    (select coalesce(elem->>'title','Structured data')
       from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(p_blocks) = 'array' then p_blocks else '[]'::jsonb end) elem
      where elem->>'type' = 'data' limit 1),
    (
      select pg_catalog.string_agg(elem->>'filename', ', ' order by ord)
        from pg_catalog.jsonb_array_elements(
          case
            when p_blocks is not null and pg_catalog.jsonb_typeof(p_blocks) = 'array' then p_blocks
            else '[]'::jsonb
          end
        ) with ordinality as items(elem, ord)
       where pg_catalog.jsonb_typeof(elem) = 'object'
         and elem->>'type' = 'artefact_ref'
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

  if p_blocks @> '[{"type":"data"}]'::jsonb then
    select pg_catalog.jsonb_agg(case when elem->>'type' = 'data' and util.is_valid_data_block(elem)
      then pg_catalog.jsonb_build_object('type','text','text',pg_catalog.concat_ws(' ',elem->>'title',elem->>'schema',
        (select pg_catalog.left(pg_catalog.string_agg(leaf #>> '{}', ' '),4096)
           from pg_catalog.jsonb_path_query(elem->'data','strict $.** ? (@.type() == "string" || @.type() == "number" || @.type() == "boolean")') leaf)))
      else elem end order by ord) into p_blocks
    from pg_catalog.jsonb_array_elements(p_blocks) with ordinality as b(elem,ord);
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


grant execute on function util.are_valid_client_text_blocks(jsonb) to nech_knowledge_writer;

alter table private.pending_answers add column if not exists message_blocks jsonb;
alter table private.pending_answers drop constraint if exists pending_answers_text_check;
alter table private.pending_answers add constraint pending_answers_text_check check (
  (status = 'waiting' and answer is not null and char_length(answer) <= 12000
    and (answer <> '' or (knowledge_request_id is null and (pg_catalog.cardinality(artefact_version_ids) > 0 or message_blocks is not null)))
    and (message_blocks is null or (knowledge_request_id is null and message_blocks @> '[{"type":"data"}]'::jsonb
      and util.are_valid_client_text_blocks(message_blocks))))
  or (status <> 'waiting' and answer is null and message_blocks is null and note is null
    and sources = '[]'::jsonb and uncertainties = '{}'::text[])
) not valid;

create or replace function private.hash_words_of_pending_answer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.status <> 'waiting' then new.message_blocks := null; end if;
    return new;
  end if;
  if new.answer <> '' then
    new.answer_hash := private.hash_words(new.answer);
  end if;
  new.other_hashes := private.other_hashes_of(new.answer, new.note, new.uncertainties);
  return new;
end;
$$;


create or replace trigger pending_answers_clear_blocks before update of status on private.pending_answers
  for each row when ((old.message_blocks is not null)) execute function private.hash_words_of_pending_answer();

create or replace function private.hash_message_content(p_blocks jsonb, p_artefact_version_ids uuid[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case when coalesce(private.text_of_message(p_blocks), '') <> '' then private.hash_message_text(p_blocks)
    when p_blocks @> '[{"type":"data"}]'::jsonb then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      'data:' || pg_catalog.jsonb_path_query_array(p_blocks,'$[*] ? (@.type == "data")')::text, 'UTF8')), 'hex')
    else pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('files:' || coalesce((
      select pg_catalog.string_agg(distinct f.id::text, ',' order by f.id::text)
        from pg_catalog.unnest(p_artefact_version_ids) as f(id)
    ), ''), 'UTF8')), 'hex') end
$$;

create or replace function private.refuse_message_in_place_of_answer()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_message public.messages%rowtype;
  v_mentioned uuid[];
  v_scope text;
  v_files uuid[];
  v_content_hash text;
  v_hash text;
  v_waiting record;
  v_question record;
  v_outsider record;
begin
  if tg_level = 'STATEMENT' then
    v_mentioned := array(select added.mentioned_participant_id from added);
    if v_mentioned = '{}'::uuid[] or private.current_workspace_id() is null then
      return null;
    end if;
    select m.* into strict v_message
      from (select distinct added.workspace_id, added.message_id from added) place
      join public.messages m
        on m.workspace_id = place.workspace_id
       and m.id = place.message_id;
    v_scope := 'mention';
  else
    v_message := new;
    v_scope := case when tg_op = 'UPDATE' then 'edit' else 'new' end;
  end if;

  if v_message.kind = 'knowledge_response'
     or (v_message.kind = 'event' and private.current_principal_kind() is distinct from 'machine')
     or v_message.deleted_at is not null or v_message.redacted_at is not null or not exists (
    select 1 from public.participants p
     where p.workspace_id = v_message.workspace_id
       and p.id = v_message.sender_participant_id
       and p.kind in ('agent', 'service')
  ) or (private.current_principal_kind() is distinct from 'machine' and exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = v_message.workspace_id
       and pa.message_id = v_message.id
       and pa.status in ('sent', 'changed')
  )) or private.is_share_notice(
    v_message.conversation_id, v_message.sender_participant_id, v_message.idempotency_key) then
    return new;
  end if;

  if v_message.kind <> 'message' and v_scope = 'mention' then
    return new;
  end if;

  v_files := array(
    select (b.value ->> 'versionId')::uuid
      from pg_catalog.jsonb_array_elements(v_message.blocks) as b
     where b.value ->> 'type' = 'artefact_ref'
  );
  v_content_hash := private.hash_message_content(v_message.blocks, v_files);
  if v_message.kind <> 'message' then
    foreach v_hash in array private.hashes_of(private.words_of_card(
      v_message.kind, v_message.blocks, v_message.request_id, v_message.handoff_id, v_message.approval_id)) loop
      if private.was_refused(v_message.sender_participant_id, v_message.conversation_id, v_hash, null)
         or private.has_open_no(v_message.sender_participant_id, v_message.conversation_id, v_hash, null, 'changed') then
        raise exception 'message_was_refused' using errcode = 'NB403';
      elsif exists (
        select 1 from private.find_waiting_words(v_message.sender_participant_id, v_message.conversation_id, v_hash)
      ) then
        raise exception 'message_waits_for_person:%:next::same_words', v_message.sender_participant_id using errcode = 'NB403';
      elsif private.lost_its_asker(v_message.sender_participant_id, v_message.conversation_id, v_hash) then
        raise exception 'message_waits_for_person:%:next::lost_asker', v_message.sender_participant_id using errcode = 'NB403';
      end if;
    end loop;
    return new;
  end if;

  if v_scope = 'edit' then
    v_mentioned := array(
      select mm.mentioned_participant_id
        from public.message_mentions mm
       where mm.workspace_id = v_message.workspace_id
         and mm.message_id = v_message.id
      union
      select pg_catalog.split_part(removed.pair, '/', 2)::uuid
        from pg_catalog.unnest(pg_catalog.string_to_array(
          pg_catalog.current_setting('nech.removed_mentions', true), ',')) as removed(pair)
       where pg_catalog.split_part(removed.pair, '/', 1) = v_message.id::text
    );
  end if;
  v_mentioned := coalesce(v_mentioned, '{}'::uuid[]);

  select * into v_question
    from private.find_open_question(
      v_message.sender_participant_id, v_message.conversation_id, v_message.thread_root_message_id,
      v_message.causation_id, v_mentioned);
  if found then
    raise exception 'answer_waits_for_person:%:%', v_question.question_id, v_question.state using errcode = 'NB403';
  end if;

  if private.was_refused(v_message.sender_participant_id, v_message.conversation_id, v_content_hash, null)
     and ((private.text_of_message(v_message.blocks) <> '' or v_message.blocks @> '[{"type":"data"}]'::jsonb) or exists (
       select 1 from private.find_held_file(v_message.sender_participant_id, v_message.conversation_id, v_files))) then
    raise exception 'message_was_refused' using errcode = 'NB403';
  end if;

  select * into v_outsider
    from private.find_unpermitted_outsider(
      v_message.id, v_message.conversation_id, v_message.sender_participant_id, v_message.sequence,
      v_message.thread_root_message_id, v_message.causation_id, v_message.broadcast_to_channel,
      v_mentioned, v_scope);
  if found then
    raise exception 'message_waits_for_person:%:%:%', v_outsider.participant_id, v_outsider.reason,
      coalesce(v_outsider.message_id::text, '') using errcode = 'NB403';
  end if;

  if v_scope = 'mention' then
    return new;
  end if;
  select same.reply_to_participant_id, same.reply_reason, same.reply_to_message_id
    into v_waiting
    from private.find_waiting_words(
      v_message.sender_participant_id, v_message.conversation_id, v_content_hash) same;
  if not found and v_scope = 'new' and v_files <> '{}'::uuid[] then
    select file.reply_to_participant_id, file.reply_reason, file.reply_to_message_id
      into v_waiting
      from private.find_held_file(v_message.sender_participant_id, v_message.conversation_id, v_files) file;
  end if;
  if found then
    raise exception 'message_waits_for_person:%:next::same_words', v_message.sender_participant_id using errcode = 'NB403';
  end if;
  if (case when (private.text_of_message(v_message.blocks) <> '' or v_message.blocks @> '[{"type":"data"}]'::jsonb)
        then private.was_replaced(v_message.sender_participant_id, v_message.conversation_id, v_content_hash)
        else private.lost_its_asker(v_message.sender_participant_id, v_message.conversation_id, v_content_hash)
      end) then
    raise exception 'message_waits_for_person:%:next:%', v_message.sender_participant_id,
      case when v_scope = 'new' then ':same_words' end using errcode = 'NB403';
  end if;
  return new;
end;
$$;

create or replace function private.append_or_hold_message_in_tx(
  p_conversation_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[],
  p_webhook_provider text,
  p_webhook_connection_id uuid,
  p_webhook_event_id text,
  p_artefact_version_ids uuid[],
  p_causation_id uuid,
  p_correlation_id uuid,
  p_sender_harness text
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
  broadcast_to_channel boolean,
  mention_participant_ids uuid[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_agent_id uuid := private.current_participant_id();
  v_reason text;
  v_why text;
  v_reply_to uuid;
  v_mentioned uuid[];
  v_open_question text;
  v_text text;
  v_data boolean := p_blocks @> '[{"type":"data"}]'::jsonb;
  v_answer_hash text;
  v_earlier private.pending_answers%rowtype;
  v_outsider record;
  v_answers_question_id uuid;
  v_question record;
  v_sent record;
  v_held record;
  v_published record;
  v_now timestamptz;
begin
  if (v_data and not util.are_valid_client_text_blocks(p_blocks))
     or (pg_catalog.jsonb_typeof(p_blocks) = 'array' and pg_catalog.jsonb_array_length(p_blocks)
       + (select pg_catalog.count(distinct id) from pg_catalog.unnest(p_artefact_version_ids) id) > 64) then
    outcome := 'invalid_blocks';
    return next;
    return;
  end if;
  if private.current_principal_kind() is distinct from 'machine'
     or private.is_active_principal() is not true
     or not private.has_scope('messages:send') then
    return query
      select a.* from private.append_message_in_tx(
        p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
        p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
        p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
    return;
  end if;

  replayed := false;
  inbox_count := 0;
  thread_root_message_id := p_thread_root_message_id;
  broadcast_to_channel := p_broadcast_to_channel;
  mention_participant_ids := coalesce(p_mention_participant_ids, '{}'::uuid[]);

  <<rounds>>
  for v_round in 1..2 loop
    select pa.* into v_earlier
      from private.pending_answers pa
     where pa.workspace_id = v_workspace_id
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = v_agent_id
       and p_idempotency_key = any(pa.more_keys || pa.idempotency_key)
       and pa.knowledge_request_id is not null
       and (pa.status <> 'waiting' or private.does_wait(pa))
       and (pa.status <> 'ended' or pa.id in (
         select replaced.id from private.find_replaced_reply(p_conversation_id, v_agent_id, p_idempotency_key) replaced))
     order by pa.created_at desc
     limit 1;
    if found then
      if v_data or not v_earlier.came_as_reply
         or v_earlier.answer_hash <> private.hash_message_text(p_blocks)
         or pg_catalog.cardinality(coalesce(p_artefact_version_ids, '{}'::uuid[])) > 0
         or not exists (
           select 1 from public.knowledge_requests kr
            where kr.workspace_id = v_workspace_id
              and kr.id = v_earlier.knowledge_request_id
              and kr.origin_message_id = p_thread_root_message_id
         ) then
        outcome := 'idempotency_conflict';
        return next;
        return;
      end if;
      replayed := true;
      posted_at := v_earlier.created_at;
      outcome := case v_earlier.status
        when 'refused' then 'message_was_refused'
        when 'changed' then 'person_changed'
        when 'sent' then 'ok'
        else 'waits_for_person'
      end;
      if v_earlier.status in ('sent', 'changed') then
        select m.id, m.sequence, m.posted_at into message_id, sequence, posted_at
          from public.knowledge_responses r
          join public.messages m
            on m.workspace_id = r.workspace_id
           and m.id = r.message_id
         where r.workspace_id = v_workspace_id
           and r.knowledge_request_id = v_earlier.knowledge_request_id;
      end if;
      return next;
      return;
    end if;

    select r.message_id, m.sequence, m.posted_at,
        not v_data and r.outcome = 'answered' and r.note is null and r.sources = '[]'::jsonb and r.uncertainties = '{}'::text[]
          and kr.origin_message_id is not distinct from p_thread_root_message_id
          and pg_catalog.cardinality(coalesce(p_artefact_version_ids, '{}'::uuid[])) = 0
          and private.hash_message_text(p_blocks) = private.hash_words(r.answer) as is_same
      into v_published
      from public.knowledge_responses r
      join public.knowledge_requests kr
        on kr.workspace_id = r.workspace_id
       and kr.id = r.knowledge_request_id
      join public.messages m
        on m.workspace_id = r.workspace_id
       and m.id = r.message_id
     where r.workspace_id = v_workspace_id
       and r.conversation_id = p_conversation_id
       and r.responder_participant_id = v_agent_id
       and r.idempotency_key = p_idempotency_key
       and kr.workspace_id = v_workspace_id
       and kr.conversation_id = p_conversation_id
       and kr.recipient_participant_id = v_agent_id
     limit 1;
    if found then
      if not v_published.is_same then
        outcome := 'idempotency_conflict';
        return next;
        return;
      end if;
      outcome := 'ok';
      replayed := true;
      message_id := v_published.message_id;
      sequence := v_published.sequence;
      posted_at := v_published.posted_at;
      return next;
      return;
    end if;

    select * into v_earlier
      from private.pending_answers pa
     where pa.workspace_id = v_workspace_id
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = v_agent_id
       and pa.knowledge_request_id is null
       and p_idempotency_key = any(pa.more_keys || pa.idempotency_key)
       and pa.status <> 'ended'
       and (pa.status <> 'waiting' or pa.expires_at > pg_catalog.clock_timestamp())
     order by pa.created_at desc
     limit 1;
    if found then
      if v_earlier.payload_hash <> p_payload_hash then
        outcome := 'idempotency_conflict';
        return next;
        return;
      end if;
      replayed := true;
      posted_at := v_earlier.created_at;
      message_id := v_earlier.message_id;
      outcome := case v_earlier.status
        when 'waiting' then 'waits_for_person'
        when 'refused' then 'message_was_refused'
        when 'changed' then 'person_changed'
        else 'ok'
      end;
      if message_id is not null then
        select m.sequence, m.posted_at into sequence, posted_at
          from public.messages m
         where m.workspace_id = v_workspace_id
           and m.id = v_earlier.message_id;
      end if;
      return next;
      return;
    end if;
    update private.pending_answers pa
       set more_keys = (pa.more_keys || p_idempotency_key)[greatest(1, pg_catalog.cardinality(pa.more_keys) - 48):]
     where pa.status = 'waiting'
       and not exists (
         select 1 from public.messages m
          where m.workspace_id = v_workspace_id
            and m.conversation_id = p_conversation_id
            and m.sender_participant_id = v_agent_id
            and m.idempotency_key = p_idempotency_key
       )
       and exists (
         select 1 from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = p_conversation_id
            and cm.participant_id = v_agent_id
            and cm.revoked_at is null
       )
       and pa.id = (
       select same.id
         from private.pending_answers same
         left join public.knowledge_requests answered
           on answered.workspace_id = same.workspace_id
          and answered.id = same.knowledge_request_id
        where same.workspace_id = v_workspace_id
          and same.conversation_id = p_conversation_id
          and same.agent_participant_id = v_agent_id
          and same.status = 'waiting'
          and private.does_wait(same)
          and case when same.knowledge_request_id is null then same.payload_hash = p_payload_hash
            else not v_data and same.came_as_reply
              and answered.origin_message_id = p_thread_root_message_id
              and same.answer_hash = private.hash_message_text(p_blocks)
              and pg_catalog.cardinality(coalesce(p_artefact_version_ids, '{}'::uuid[])) = 0
          end
        order by same.created_at
        limit 1
     )
    returning pa.created_at into posted_at;
    if found then
      outcome := 'waits_for_person';
      replayed := true;
      return next;
      return;
    end if;
    exit when v_round = 2;

    for v_try in 1..2 loop
      v_reason := null;
      begin
        select a.* into strict v_sent
          from private.append_message_in_tx(
            p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
            p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
            p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
        if v_sent.outcome = 'ok' and not v_sent.replayed and (exists (
          select 1 from private.find_replaced_reply(p_conversation_id, v_agent_id, p_idempotency_key)
        ) or exists (
          select 1 from private.pending_answers decided
           where decided.workspace_id = v_workspace_id
             and decided.conversation_id = p_conversation_id
             and decided.agent_participant_id = v_agent_id
             and p_idempotency_key = any(decided.more_keys || decided.idempotency_key)
             and decided.came_as_reply
             and decided.status <> 'ended'
             and (decided.status <> 'waiting' or private.does_wait(decided))
        )) then
          raise exception 'the_reply_was_replaced' using errcode = 'NB407';
        end if;
      exception
        when sqlstate 'NB403' then
          get stacked diagnostics v_reason = message_text;
        when sqlstate 'NB407' then
          continue rounds;
      end;
      if v_reason is null then
        if v_sent.outcome = 'ok' and not v_sent.replayed and p_thread_root_message_id is not null then
          perform private.end_waiting_reply(v_agent_id, p_thread_root_message_id, v_sent.message_id);
        end if;
        return query
          select v_sent.outcome, v_sent.message_id, v_sent.sequence, v_sent.posted_at, v_sent.outbox_id,
              v_sent.inbox_count, v_sent.replayed, v_sent.thread_root_message_id, v_sent.broadcast_to_channel,
              v_sent.mention_participant_ids;
        return;
      end if;
      exit when v_data or p_thread_root_message_id is null
        or (v_reason like 'message_waits_for_person:%' and v_reason not like '%:same_words')
        or pg_catalog.cardinality(coalesce(p_artefact_version_ids, '{}'::uuid[])) > 0;
      v_text := private.text_of_message(p_blocks);
      exit when pg_catalog.char_length(v_text) not between 1 and 12000;
      select kr.id, kr.requester_participant_id, private.early_reply_at(kr.id) is not null as has_reply,
          private.has_scope('knowledge:write') as may_answer,
          private.pending_answer_blocker(p_conversation_id, v_agent_id, kr.requester_participant_id) is not null as is_blocked,
          exists (
            select 1 from public.participants asker
             where asker.workspace_id = kr.workspace_id
               and asker.id = kr.requester_participant_id
               and asker.kind = 'external_contact'
          ) as is_of_guest
        into v_question
        from public.knowledge_requests kr
       where kr.workspace_id = v_workspace_id
         and kr.conversation_id = p_conversation_id
         and kr.origin_message_id = p_thread_root_message_id
         and kr.recipient_participant_id = v_agent_id
         and kr.status = 'open'
         and kr.expires_at > pg_catalog.clock_timestamp()
         and (v_reason not like '%:open' or exists (select 1 from private.unpermitted_answer_audience(kr.id)));
      if not found then
        continue when v_reason like '%:open';
        exit;
      end if;
      exit when v_reason = 'message_was_refused' and private.was_refused(
        v_agent_id, p_conversation_id, private.hash_message_text(p_blocks), v_question.id);
      exit when v_question.has_reply and exists (
        select 1 from private.pending_answers structured
         where structured.workspace_id = v_workspace_id
           and structured.knowledge_request_id = v_question.id
           and structured.status = 'waiting'
           and not structured.came_as_reply
      );
      exit when v_question.is_of_guest and v_question.is_blocked;
      if v_question.has_reply or v_question.is_blocked or not v_question.may_answer then
        v_answers_question_id := v_question.id;
        v_reason := 'message_waits_for_person:' || v_question.requester_participant_id::text || ':question:'
          || p_thread_root_message_id::text;
        exit;
      end if;
      begin
        select * into strict v_held
          from private.answer_or_replace_in_tx(
            v_question.id, 'answered', v_text, null, '[]'::jsonb, '{}'::text[], null, p_idempotency_key, true);
        if v_held.outcome in ('invalid_transition', 'knowledge_request_expired') then
          raise exception 'the_question_ended' using errcode = 'NB407';
        end if;
        continue rounds when v_held.outcome in ('person_changed', 'person_refused');
      exception when sqlstate 'NB407' then
        continue;
      end;
      outcome := case v_held.outcome
        when 'ok' then 'ok'
        when 'waits_for_person' then 'waits_for_person'
        when 'answer_was_refused' then 'message_was_refused'
        when 'idempotency_conflict' then 'idempotency_conflict'
      end;
      exit when outcome is null;
      replayed := v_held.replayed;
      message_id := v_held.message_id;
      sequence := v_held.sequence;
      posted_at := v_held.created_at;
      return next;
      return;
    end loop;
    if v_reason = 'message_was_refused' then
      outcome := 'message_was_refused';
      return next;
      return;
    end if;
    if v_reason not like 'message_waits_for_person:%' then
      raise exception using message = v_reason, errcode = 'NB403';
    end if;
    v_reply_to := pg_catalog.split_part(v_reason, ':', 2)::uuid;
    v_why := pg_catalog.split_part(v_reason, ':', 3);
    v_mentioned := mention_participant_ids || private.find_inline_mentions(p_conversation_id, p_blocks);
    if exists (
      select 1
        from private.find_waiting_words(
          v_agent_id, p_conversation_id, private.hash_message_content(p_blocks, p_artefact_version_ids)) same
        join public.knowledge_requests answered
          on answered.workspace_id = v_workspace_id
         and answered.id = same.question_id
         and not exists (
           select 1 from public.knowledge_requests here
            where here.workspace_id = v_workspace_id
              and here.origin_message_id = p_thread_root_message_id
              and here.recipient_participant_id = v_agent_id
              and here.id <> same.question_id
         )
        join private.people_reached(
          pg_catalog.gen_random_uuid(), p_conversation_id, v_agent_id, 9223372036854775807,
          p_thread_root_message_id, p_causation_id, v_mentioned) reached
          on case when answered.requester_participant_id = any(private.side_of(v_agent_id))
            then reached.participant_id = answered.requester_participant_id and reached.reason = 'mentions'
            else reached.participant_id = any(private.side_in_chat(answered.requester_participant_id, p_conversation_id)) end
    ) then
      raise exception 'message_waits_for_person:%:next::same_words', v_agent_id using errcode = 'NB403';
    end if;
    if v_reason like '%:same_words' then
      select * into v_outsider
        from private.find_unpermitted_outsider(
          pg_catalog.gen_random_uuid(), p_conversation_id, v_agent_id, 9223372036854775807,
          p_thread_root_message_id, p_causation_id, p_broadcast_to_channel, v_mentioned, 'new');
      if not found then
        select reached.participant_id, reached.reason, reached.message_id
          into v_outsider
          from private.people_reached(
            pg_catalog.gen_random_uuid(), p_conversation_id, v_agent_id, 9223372036854775807,
            p_thread_root_message_id, p_causation_id, v_mentioned) reached
          join public.conversation_members cm
            on cm.workspace_id = v_workspace_id
           and cm.conversation_id = p_conversation_id
           and cm.participant_id = reached.participant_id
           and cm.revoked_at is null
         where not reached.participant_id = any(private.side_of(v_agent_id))
           and private.side_in_chat(reached.participant_id, p_conversation_id) <> '{}'::uuid[]
         order by pg_catalog.array_position(array['mentions', 'answers', 'thread'], reached.reason), reached.participant_id
         limit 1;
      end if;
      v_reply_to := coalesce(v_outsider.participant_id, v_agent_id);
      v_why := coalesce(v_outsider.reason, 'next');
      v_reason := 'message_waits_for_person:' || v_reply_to::text || ':' || v_why || ':'
        || coalesce(v_outsider.message_id::text, '');
    end if;
    if v_why = 'next' and v_reply_to = any(v_mentioned) then
      v_why := 'mentions';
    end if;
    v_answer_hash := private.hash_message_content(p_blocks, p_artefact_version_ids);
    select 'answer_waits_for_person:' || q.question_id::text || ':' || q.state
      into v_open_question
      from (
        select open.question_id, open.state
          from private.find_open_question(
            v_agent_id, p_conversation_id, p_thread_root_message_id, p_causation_id, v_mentioned) open
        union all
        select same.knowledge_request_id, case when same.came_as_reply then 'open' else 'waiting' end
          from private.pending_answers same
          join public.knowledge_requests kr
            on kr.workspace_id = same.workspace_id
           and kr.id = same.knowledge_request_id
           and kr.status = 'open'
           and kr.expires_at > pg_catalog.clock_timestamp()
         where same.workspace_id = v_workspace_id
           and same.conversation_id = p_conversation_id
           and same.agent_participant_id = v_agent_id
           and same.status = 'waiting'
           and same.answer_hash = v_answer_hash
           and same.knowledge_request_id = v_answers_question_id
      ) q
     limit 1;
    if found then
      raise exception using message = v_open_question, errcode = 'NB403';
    end if;

    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id in (v_agent_id, v_reply_to)
     order by p.id::text asc
     for share;
    if private.is_active_principal() is not true then
      outcome := 'forbidden_participant';
      return next;
      return;
    end if;
    perform 1
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = p_conversation_id
     for no key update;
  end loop;

  v_text := coalesce(private.text_of_message(p_blocks), '');
  if pg_catalog.char_length(v_text) > 12000
     or (not v_data and v_text = '' and coalesce(pg_catalog.cardinality(p_artefact_version_ids), 0) = 0) then
    outcome := 'message_too_long_to_wait';
    return next;
    return;
  end if;
  if pg_catalog.cardinality(p_artefact_version_ids) > 0 and not exists (
    select 1 from private.lock_and_verify_clean_artefact_versions_in_tx(p_artefact_version_ids, p_conversation_id)
  ) then
    outcome := 'artefact_unavailable';
    return next;
    return;
  end if;
  if private.was_refused(v_agent_id, p_conversation_id, v_answer_hash, v_answers_question_id)
     and (v_data or v_text <> '' or exists (
       select 1 from private.find_held_file(v_agent_id, p_conversation_id, p_artefact_version_ids))) then
    outcome := 'message_was_refused';
    return next;
    return;
  end if;
  v_now := pg_catalog.clock_timestamp();

  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = v_now
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
     and pa.expires_at <= v_now;

  update private.pending_answers pa
     set newer_text_at = v_now
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.thread_root_message_id is not distinct from p_thread_root_message_id
     and pa.reply_to_participant_id = v_reply_to
     and pa.knowledge_request_id is null
     and pa.status = 'waiting';
  if found then
    outcome := 'message_already_waits';
    return next;
    return;
  end if;
  replayed := false;

  insert into private.pending_answers (
    workspace_id, conversation_id, agent_participant_id, outcome, answer, as_of_at,
    idempotency_key, payload_hash, answer_hash, created_at, expires_at,
    reply_to_participant_id, reply_reason, reply_to_message_id, thread_root_message_id, broadcast_to_channel,
    causation_id, correlation_id, mention_participant_ids, artefact_version_ids, sender_harness,
    message_blocks, reached_participant_ids, held_for_message_ids
  ) values (
    v_workspace_id, p_conversation_id, v_agent_id, 'answered', v_text, v_now,
    p_idempotency_key, p_payload_hash, v_answer_hash, v_now, v_now + interval '7 days',
    v_reply_to, v_why, nullif(pg_catalog.split_part(v_reason, ':', 4), '')::uuid,
    p_thread_root_message_id, p_broadcast_to_channel,
    p_causation_id, p_correlation_id, mention_participant_ids, coalesce(p_artefact_version_ids, '{}'::uuid[]),
    p_sender_harness, case when v_data then p_blocks end, array(
      select distinct reached.participant_id
        from private.people_reached(
          pg_catalog.gen_random_uuid(), p_conversation_id, v_agent_id, 9223372036854775807,
          p_thread_root_message_id, p_causation_id, v_mentioned) reached
    ), array(
      select distinct outsider.message_id
        from private.find_outsiders_of_message(
          pg_catalog.gen_random_uuid(), p_conversation_id, v_agent_id, 9223372036854775807,
          p_thread_root_message_id, p_causation_id, p_broadcast_to_channel, v_mentioned, 'new') outsider
       where outsider.reason in ('question', 'no_answer')
    )
  );
  outcome := 'waits_for_person';
  posted_at := v_now;
  return next;
end;
$$;

create or replace function private.message_review_key(p_seen_key text, p_blocks jsonb)
returns text language sql immutable set search_path = '' as $$
  select case when p_blocks is null then p_seen_key else
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_seen_key || p_blocks::text, 'UTF8')), 'hex')
  end
$$;

revoke all on function private.message_review_key(text,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.message_review_key(text,jsonb) to nech_knowledge_writer;

create or replace function private.decide_pending_message_in_tx(
  p_pending_answer_id uuid,
  p_decision text,
  p_answer text,
  p_always text,
  p_seen_key text,
  p_idempotency_key text
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  status text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  decided_at timestamptz,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_answer text := pg_catalog.btrim(p_answer, E' \t\r\n');
  v_hash text;
  v_now timestamptz;
  v_peek record;
  v_caller public.participants%rowtype;
  v_agent public.participants%rowtype;
  v_pending private.pending_answers%rowtype;
  v_status text;
  v_blocker text;
  v_is_member_reader boolean;
  v_guest_ids uuid[];
  v_files jsonb := '[]'::jsonb;
  v_blocks jsonb;
  v_core record;
begin
  replayed := false;
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    outcome := 'forbidden';
    return next;
    return;
  end if;
  if p_pending_answer_id is null
     or p_decision is null or p_decision not in ('send', 'refuse')
     or (p_always is not null and p_always not in ('chat', 'workspace'))
     or p_seen_key is null
     or p_idempotency_key is null or pg_catalog.char_length(p_idempotency_key) not between 1 and 256
     or (p_answer is not null and pg_catalog.char_length(v_answer) not between 1 and 12000)
     or (p_decision = 'refuse' and (p_answer is not null or p_always is not null)) then
    outcome := 'invalid_input';
    return next;
    return;
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'v', 1, 'id', p_pending_answer_id, 'decision', p_decision,
      'answer', v_answer, 'always', p_always, 'seenKey', p_seen_key
    )::text, 'UTF8')), 'hex');

  select pa.conversation_id, pa.agent_participant_id, pa.reply_to_participant_id into v_peek
    from private.pending_answers pa
   where pa.workspace_id = v_workspace_id
     and pa.id = p_pending_answer_id
     and pa.knowledge_request_id is null;
  if not found then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;

  perform 1 from public.contacts ct
   where ct.workspace_id = v_workspace_id and ct.participant_id = v_peek.reply_to_participant_id
   order by ct.id::text asc for share;
  perform 1 from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id in (v_caller_id, v_peek.agent_participant_id, v_peek.reply_to_participant_id)
   order by p.id::text asc for share;
  select * into v_caller from public.participants p where p.workspace_id = v_workspace_id and p.id = v_caller_id;
  select * into v_agent from public.participants p
   where p.workspace_id = v_workspace_id and p.id = v_peek.agent_participant_id;
  if v_caller.revoked_at is not null
     or private.may_act_as_participant(v_caller.id, v_caller.role, v_agent.kind, v_agent.owner_participant_id) is not true then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;
  perform 1 from public.conversations c
   where c.workspace_id = v_workspace_id and c.id = v_peek.conversation_id for no key update;
  perform 1 from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id in (v_peek.agent_participant_id, v_peek.reply_to_participant_id)
   order by cm.participant_id::text asc for share;
  select * into v_pending from private.pending_answers pa
   where pa.workspace_id = v_workspace_id and pa.id = p_pending_answer_id for update;

  status := v_pending.status;
  decided_at := v_pending.decided_at;
  if v_pending.decision_key = p_idempotency_key and v_pending.decided_by_participant_id = v_caller_id then
    if v_pending.decision_hash <> v_hash then
      outcome := 'idempotency_conflict';
      return next;
      return;
    end if;
    outcome := 'ok';
    replayed := true;
    message_id := v_pending.message_id;
    return next;
    return;
  end if;

  select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
      coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
    into v_is_member_reader, v_guest_ids
    from private.message_audience(v_pending.agent_participant_id, v_pending.conversation_id,
      v_pending.thread_root_message_id, v_pending.reply_to_participant_id) q;
  if pg_catalog.cardinality(v_pending.artefact_version_ids) > 0 then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'type', 'artefact_ref', 'artefactId', v.artefact_id, 'versionId', v.version_id,
          'versionNumber', v.version_number, 'filename', v.filename,
          'detectedMimeType', v.detected_mime_type, 'sizeBytes', v.size_bytes, 'sha256', v.sha256)
        order by pg_catalog.array_position(v_pending.artefact_version_ids, v.version_id)), '[]'::jsonb)
      into v_files
      from private.lock_and_verify_clean_artefact_versions_in_tx(
        v_pending.artefact_version_ids, v_pending.conversation_id) v;
  end if;
  v_blocker := coalesce(private.pending_message_blocker(v_pending.id),
    case when pg_catalog.jsonb_array_length(v_files) <> pg_catalog.cardinality(v_pending.artefact_version_ids)
      then 'file_gone' end);
  v_now := pg_catalog.clock_timestamp();
  outcome := case
    when v_pending.status in ('sent', 'changed', 'refused') then 'already_decided'
    when v_pending.status = 'ended' or v_pending.expires_at <= v_now then 'question_ended'
    when v_blocker is not null then v_blocker
    when private.message_review_key(
      private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids),
      v_pending.message_blocks)
      <> p_seen_key then 'stale_view'
    when p_always = 'workspace' and not (v_is_member_reader and v_guest_ids = '{}'::uuid[]) then 'invalid_input'
    else 'ok'
  end;
  if outcome <> 'ok' and not (p_decision = 'refuse' and outcome is not distinct from v_blocker) then
    return next;
    return;
  end if;

  if p_always is not null then
    insert into private.answer_permissions (
      workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id,
      granted_by_participant_id, granted_at
    )
    select v_workspace_id, v_agent.id, q.audience,
        case when p_always = 'chat' then v_pending.conversation_id end, q.guest_participant_id, v_caller_id, v_now
      from (
        select 'members'::text as audience, null::uuid as guest_participant_id where v_is_member_reader
        union all
        select 'guest'::text, g from pg_catalog.unnest(v_guest_ids) as g
      ) q
    on conflict do nothing;
  end if;

  v_status := case when p_decision = 'refuse' then 'refused' when v_answer is null then 'sent' else 'changed' end;
  if v_status <> 'refused' then
    message_id := pg_catalog.gen_random_uuid();
  end if;
  update private.pending_answers pa
     set status = v_status, answer = null, message_id = decide_pending_message_in_tx.message_id,
         answer_hash = case when v_blocker = 'file_gone'
           then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pa.id::text, 'UTF8')), 'hex')
           else pa.answer_hash end,
         decided_by_participant_id = v_caller_id, decided_at = v_now,
         decision_key = p_idempotency_key, decision_hash = v_hash
   where pa.workspace_id = v_workspace_id
     and pa.id = v_pending.id;

  if v_status <> 'refused' then
    v_blocks := case
      when v_pending.message_blocks is not null and v_answer is null then v_pending.message_blocks
      when v_pending.message_blocks is not null then
        pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type','text','text',v_answer))
        || pg_catalog.jsonb_path_query_array(v_pending.message_blocks,'$[*] ? (@.type == "data")')
      when coalesce(v_answer, v_pending.answer) = '' then '[]'::jsonb
      else pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('type', 'text', 'text', coalesce(v_answer, v_pending.answer))) end
      || v_files;
    select * into strict v_core
      from private.append_message_core_with_refs_in_tx(
        v_pending.conversation_id, v_pending.agent_participant_id, message_id,
        v_pending.idempotency_key, v_pending.payload_hash, v_blocks, 'message',
        null, null, v_pending.correlation_id, v_pending.causation_id, v_pending.thread_root_message_id,
        v_pending.broadcast_to_channel, array(
          select cm.participant_id
            from public.conversation_members cm
            join public.participants p
              on p.workspace_id = cm.workspace_id
             and p.id = cm.participant_id
             and p.revoked_at is null
           where cm.workspace_id = v_workspace_id
             and cm.conversation_id = v_pending.conversation_id
             and cm.participant_id = any(v_pending.mention_participant_ids)
             and cm.revoked_at is null
             and (p.kind <> 'external_contact' or p.id in (select private.guests_in_chat(v_pending.conversation_id)))
        ), null,
        private.find_inline_mentions(v_pending.conversation_id, v_blocks), null, null, v_pending.sender_harness);
    sequence := v_core.sequence;
    outbox_id := v_core.outbox_id;
  end if;
  outcome := 'ok';
  status := v_status;
  decided_at := v_now;
  return next;
end;
$$;

create or replace function private.list_pending_messages_with_blocks_in_tx(p_limit integer)
returns table (
  pending_answer_id uuid,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  agent_participant_id uuid,
  asker_participant_id uuid,
  asker_side text,
  reply_reason text,
  asker_text text,
  asker_text_at timestamptz,
  answer text,
  filenames text[],
  expires_at timestamptz,
  newer_text_at timestamptz,
  reader_participant_ids uuid[],
  may_permit_workspace boolean,
  blocked_by text,
  seen_key text,
  waits_since timestamptz,
  data_blocks jsonb
)
language sql
volatile
security definer
set search_path = ''
as $$
  select held.pending_answer_id, held.conversation_id, held.conversation_kind,
         held.channel_slug, held.channel_name, held.agent_participant_id, held.asker_participant_id,
         held.asker_side, held.reply_reason, held.asker_text, held.asker_text_at, held.answer,
         held.filenames, held.expires_at, held.newer_text_at, held.reader_participant_ids,
         held.may_permit_workspace, held.blocked_by,
         private.message_review_key(held.seen_key, pa.message_blocks), held.waits_since,
         coalesce(pg_catalog.jsonb_path_query_array(pa.message_blocks,'$[*] ? (@.type == "data")'), '[]'::jsonb)
    from private.list_pending_messages_in_tx(p_limit) held
    join private.pending_answers pa on pa.id = held.pending_answer_id
      and pa.workspace_id = private.current_workspace_id() and pa.status = 'waiting'
   order by held.waits_since, held.pending_answer_id
$$;

grant create on schema private to nech_knowledge_writer;
alter function private.list_pending_messages_with_blocks_in_tx(integer) owner to nech_knowledge_writer;
revoke create on schema private from nech_knowledge_writer;
revoke all on function private.list_pending_messages_with_blocks_in_tx(integer) from public, anon, authenticated, service_role;
grant execute on function private.list_pending_messages_with_blocks_in_tx(integer) to nech_tenant;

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
  sender_participant_id uuid,
  blocks jsonb,
  mention_participant_ids uuid[]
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
  v_inline_tokens jsonb := '[]'::jsonb;
  v_inline_candidate_ids uuid[] := '{}'::uuid[];
  v_existing_all uuid[] := '{}'::uuid[];
  v_existing_explicit uuid[] := '{}'::uuid[];
  v_target_explicit uuid[] := '{}'::uuid[];
  v_added_explicit uuid[] := '{}'::uuid[];
  v_inline_budget integer := 0;
  v_target_inline uuid[] := '{}'::uuid[];
  v_target_all uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_msg record;
  v_target_id uuid;
  v_target_ok boolean;
  v_tok jsonb;
  v_tok_idx integer := 0;
  v_resolved_pid uuid;
  v_existing_refs jsonb := '[]'::jsonb;
  v_merged_blocks jsonb;
  v_next_revision integer;
  v_next_edited_at timestamptz;
  v_final_mentions uuid[] := '{}'::uuid[];
begin
  if private.current_auth_mode() = 'adapter' then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null
     or p_replace_mentions is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if not util.are_valid_client_text_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if p_expected_revision is not null and p_expected_revision < 0 then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if p_replace_mentions then
    if p_mention_participant_ids is not null then
      if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
      select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
        into v_requested_mentions
        from pg_catalog.unnest(p_mention_participant_ids) as pid;
      if coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 50 then
        return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not exists (
      select 1
        from public.contacts ct
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.status = 'active' and ct.revoked_at is null
    ) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select m.sender_participant_id, m.kind, m.redacted_at, m.deleted_at
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id));

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.kind <> 'message' or v_msg.redacted_at is not null then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'kind', t.token_kind,
        'handle', t.handle,
        'participantId', t.participant_id
      )
      order by t.ord asc
    ),
    '[]'::jsonb
  )
    into v_inline_tokens
    from private.extract_inline_mention_tokens(p_blocks, 50) as t;

  select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
    into v_inline_candidate_ids
    from (
      select p.id as cid
        from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
        join public.participants p
          on p.workspace_id = v_workspace_id
         and tok->>'kind' = 'handle'
         and p.handle = tok->>'handle'
      union
      select (tok->>'participantId')::uuid as cid
        from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
       where tok->>'kind' = 'id'
         and tok->>'participantId' is not null
    ) as cands;

  if v_principal_kind = 'external-contact'
     or (p_replace_mentions and coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 0)
     or coalesce(pg_catalog.array_length(v_inline_candidate_ids, 1), 0) > 0 then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or ct.participant_id = any(v_requested_mentions || v_inline_candidate_ids)
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
      || v_inline_candidate_ids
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
    m.kind,
    m.blocks,
    m.revision_count,
    m.edited_at,
    m.posted_at,
    m.redacted_at, m.deleted_at,
    m.thread_root_message_id,
    m.broadcast_to_channel
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id))
   for no key update;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.kind <> 'message' or v_msg.redacted_at is not null then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[]),
         coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc) filter (where mm.source = 'explicit'), '{}'::uuid[])
    into v_existing_all, v_existing_explicit
    from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

  if p_expected_revision is not null and v_msg.revision_count <> p_expected_revision then
    return query select 'stale_revision'::text, null::uuid, null::bigint, v_msg.revision_count, v_msg.edited_at, v_msg.posted_at, v_msg.thread_root_message_id, v_msg.broadcast_to_channel, v_msg.sender_participant_id, v_msg.blocks, v_existing_all;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_existing_refs
    from pg_catalog.jsonb_array_elements(v_msg.blocks) with ordinality as items(elem, ord)
   where elem->>'type' = 'artefact_ref';

  v_merged_blocks := p_blocks || v_existing_refs;

  if pg_catalog.jsonb_array_length(v_merged_blocks) > 64 or not util.are_valid_live_message_blocks(v_merged_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;
  if p_replace_mentions or (v_msg.blocks is distinct from v_merged_blocks) then
    if p_replace_mentions then
      v_target_explicit := v_requested_mentions;
    else
      v_target_explicit := v_existing_explicit;
    end if;

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_added_explicit
      from pg_catalog.unnest(v_target_explicit) as pid
     where not (pid = any(v_existing_explicit));

    foreach v_target_id in array v_added_explicit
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
                  and ct.status = 'active' and ct.revoked_at is null
             )
           )
      ) into v_target_ok;

      if not v_target_ok then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
    end loop;

    v_inline_budget := 50 - coalesce(pg_catalog.array_length(v_target_explicit, 1), 0);
    v_tok_idx := 0;
    for v_tok in select value from pg_catalog.jsonb_array_elements(v_inline_tokens)
    loop
      v_tok_idx := v_tok_idx + 1;
      if v_tok_idx > v_inline_budget then
        exit;
      end if;

      v_resolved_pid := null;
      if (v_tok->>'kind') = 'handle' then
        select p.id
          into v_resolved_pid
          from public.participants p
          join public.conversation_members cm
            on cm.workspace_id = p.workspace_id
           and cm.participant_id = p.id
         where p.workspace_id = v_workspace_id
           and p.handle = v_tok->>'handle'
           and p.id = any(v_lock_participant_ids)
           and p.revoked_at is null
           and cm.conversation_id = p_conversation_id
           and cm.revoked_at is null
           and (
             p.kind <> 'external_contact'
             or exists (
               select 1
                 from public.contacts ct
                where ct.workspace_id = p.workspace_id
                  and ct.participant_id = p.id
                  and ct.status = 'active' and ct.revoked_at is null
             )
           );
      elsif (v_tok->>'kind') = 'id' then
        select p.id
          into v_resolved_pid
          from public.participants p
          join public.conversation_members cm
            on cm.workspace_id = p.workspace_id
           and cm.participant_id = p.id
         where p.workspace_id = v_workspace_id
           and p.id = (v_tok->>'participantId')::uuid
           and p.revoked_at is null
           and cm.conversation_id = p_conversation_id
           and cm.revoked_at is null
           and (
             p.kind <> 'external_contact'
             or exists (
               select 1
                 from public.contacts ct
                where ct.workspace_id = p.workspace_id
                  and ct.participant_id = p.id
                  and ct.status = 'active' and ct.revoked_at is null
             )
           );
      end if;

      if v_resolved_pid is not null
         and not (v_resolved_pid = any(v_target_explicit))
         and not (v_resolved_pid = any(v_target_inline)) then
        v_target_inline := v_target_inline || v_resolved_pid;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
      into v_target_all
      from pg_catalog.unnest(v_target_explicit || v_target_inline) as pid
     where pid is not null;

    delete from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and not (mm.mentioned_participant_id = any(v_target_all));

    update public.message_mentions mm
       set source = 'explicit'
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and mm.mentioned_participant_id = any(v_target_explicit)
       and mm.source <> 'explicit';

    update public.message_mentions mm
       set source = 'inline'
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and mm.mentioned_participant_id = any(v_target_inline)
       and mm.source <> 'inline';

    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id,
      source
    )
    select
      v_workspace_id,
      p_conversation_id,
      p_message_id,
      ins.pid,
      ins.src
      from (
        select pid, 'explicit'::text as src
          from pg_catalog.unnest(v_target_explicit) as pid
         where not (pid = any(v_existing_all))
        union all
        select pid, 'inline'::text as src
          from pg_catalog.unnest(v_target_inline) as pid
         where not (pid = any(v_existing_all))
      ) as ins
     order by ins.pid::text asc;
  end if;

  if v_msg.blocks is distinct from v_merged_blocks then
    v_next_revision := v_msg.revision_count + 1;
    v_next_edited_at := now();

    update public.messages m
       set blocks = v_merged_blocks,
           revision_count = v_next_revision,
           edited_at = v_next_edited_at
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id;
  else
    v_next_revision := v_msg.revision_count;
    v_next_edited_at := v_msg.edited_at;
  end if;

  select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[])
    into v_final_mentions
    from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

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
      v_msg.sender_participant_id,
      v_merged_blocks,
      v_final_mentions;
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
  if private.current_auth_mode() = 'adapter' then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;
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

  perform private.lock_files_of_message_in_tx(p_conversation_id, p_message_id);

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
    m.kind,
    m.redacted_at,
    m.deleted_at,
    m.deleted_by_participant_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id))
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

  if v_msg.kind <> 'message' or v_msg.redacted_at is not null then
    return query select 'message_immutable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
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

  delete from private.message_artefact_refs r
   where r.workspace_id = v_workspace_id and r.message_id = p_message_id;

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

create or replace function private.preview_message_deletion_in_tx(p_conversation_id uuid, p_message_id uuid)
returns table (artefact_id uuid, filename text, stays_because text, uploaded_by_participant_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select f.artefact_id, f.filename, f.stays_because, f.uploaded_by_participant_id
    from public.messages m
    cross join lateral private.find_file_fates(m.id, array(
      select (b.value ->> 'versionId')::uuid
        from pg_catalog.jsonb_array_elements(m.blocks) with ordinality b
       where b.value ->> 'type' = 'artefact_ref'
       order by b.ordinality
    )) f
   where private.is_active_principal()
     and private.has_scope('messages:read')
     and private.is_conversation_member(private.current_workspace_id(), p_conversation_id)
     and m.workspace_id = private.current_workspace_id()
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
     and m.deleted_at is null
     and m.redacted_at is null
     and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_message_visible_to_principal(m.workspace_id, m.conversation_id, m.id))
   order by f.place
$$;

alter table public.messages drop constraint if exists messages_redacted_pair_check;
alter table public.messages add constraint messages_redacted_pair_check check (
  ((redacted_at is null) = (redacted_by_participant_id is null))
  and (redacted_at is null or deleted_at is null)
) not valid;

alter table public.messages drop constraint if exists messages_blocks_live_or_tombstone_check;
alter table public.messages add constraint messages_blocks_live_or_tombstone_check check (
  (deleted_at is null and redacted_at is null and kind = 'message' and util.are_valid_live_message_blocks(blocks))
  or (deleted_at is null and redacted_at is null and kind in ('request','response','event') and util.are_valid_request_message_blocks(blocks, request_id))
  or (deleted_at is null and redacted_at is null and kind = 'handoff' and util.are_valid_handoff_message_blocks(blocks, handoff_id))
  or (deleted_at is null and redacted_at is null and kind in ('knowledge_request','knowledge_response') and util.are_valid_knowledge_message_blocks(blocks, knowledge_request_id, kind))
  or (deleted_at is null and redacted_at is null and kind in ('approval_request','approval_response') and jsonb_typeof(blocks) = 'array'
      and jsonb_array_length(blocks) >= 1 and not jsonb_path_exists(blocks, '$[*] ? (@.type != "text")')
      and util.are_valid_live_message_blocks(blocks))
  or (deleted_at is not null and redacted_at is null and kind = 'message' and blocks in ('[]'::jsonb,'[{"type":"redacted"}]'::jsonb))
  or (deleted_at is null and redacted_at is not null and kind = 'message'
      and blocks = '[{"type":"redacted","reason":"correlated_redaction"}]'::jsonb)
  or (deleted_at is null and redacted_at is not null and kind <> 'message'
      and util.are_valid_redacted_message_blocks(blocks, kind, request_id, handoff_id, knowledge_request_id))
) not valid;

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old_refs jsonb;
  v_new_refs jsonb;
begin
  if current_user <> 'nech_message_writer' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.sender_participant_id is distinct from old.sender_participant_id
     or new.sender_harness is distinct from old.sender_harness
     or new.sequence is distinct from old.sequence
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.thread_root_message_id is distinct from old.thread_root_message_id
     or new.broadcast_to_channel is distinct from old.broadcast_to_channel
     or new.posted_at is distinct from old.posted_at
     or new.kind is distinct from old.kind
     or new.request_id is distinct from old.request_id
     or new.handoff_id is distinct from old.handoff_id
     or new.knowledge_request_id is distinct from old.knowledge_request_id
     or new.correlation_id is distinct from old.correlation_id
     or new.hop_depth is distinct from old.hop_depth
     or new.workflow_key is distinct from old.workflow_key
     or new.approval_id is distinct from old.approval_id
     or new.policy_request_id is distinct from old.policy_request_id
     or new.causation_id is distinct from old.causation_id then
    raise exception 'immutable message envelope column cannot change' using errcode = '42501';
  end if;

  if old.kind <> 'message' then
    if new.blocks is distinct from old.blocks
       or new.deleted_at is distinct from old.deleted_at
       or new.deleted_by_participant_id is distinct from old.deleted_by_participant_id
       or new.revision_count is distinct from old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'correlated message is immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.redacted_at is not null or old.deleted_at is not null then
    raise exception 'soft-deleted message tombstone is immutable' using errcode = '42501';
  end if;

  if new.deleted_at is null then
    if new.deleted_by_participant_id is not null then
      raise exception 'deleted_by_participant_id must be null on live message' using errcode = '23514';
    end if;
    if not util.are_valid_live_message_blocks(new.blocks) then
      raise exception 'invalid live message blocks' using errcode = '23514';
    end if;
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_old_refs
      from pg_catalog.jsonb_array_elements(old.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_new_refs
      from pg_catalog.jsonb_array_elements(new.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    if v_new_refs is distinct from v_old_refs then
      raise exception 'message artefact_ref attachments are immutable' using errcode = '42501';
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
    if old.blocks @> '[{"type":"data"}]'::jsonb and new.blocks = '[]'::jsonb then
      new.blocks := '[{"type":"redacted"}]'::jsonb;
    end if;
    if new.deleted_by_participant_id is null
       or new.blocks not in ('[]'::jsonb,'[{"type":"redacted"}]'::jsonb)
       or new.revision_count <> old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'invalid soft-delete message transition' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.clear_structured_message_copies()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  prior_op text := pg_catalog.current_setting('nech.compliance_op', true);
begin
  if old.revision_count > 0 then
    perform private.begin_compliance_op('purge',new.workspace_id);
    delete from public.message_revisions r where r.workspace_id = new.workspace_id and r.message_id = new.id
    and (old.blocks @> '[{"type":"data"}]'::jsonb or r.previous_blocks @> '[{"type":"data"}]'::jsonb);
    perform private.end_compliance_op('purge',new.workspace_id);
    perform pg_catalog.set_config('nech.compliance_op', coalesce(prior_op,''),true);
  end if;
  update public.scheduled_messages s set blocks = '[{"type":"text","text":"[redacted]"}]'::jsonb
    where s.workspace_id = new.workspace_id and s.blocks @> '[{"type":"data"}]'::jsonb
      and (s.sent_message_id = new.id or s.held_pending_answer_id in (
        select pa.id from private.pending_answers pa where pa.workspace_id = new.workspace_id and pa.message_id = new.id));
  return new;
end;
$$;

grant update (blocks) on table public.scheduled_messages to nech_compliance_writer;
grant execute on function util.are_valid_client_text_blocks(jsonb) to nech_compliance_writer;
grant create on schema private to nech_compliance_writer;
alter function private.clear_structured_message_copies() owner to nech_compliance_writer;
revoke create on schema private from nech_compliance_writer;
revoke all on function private.clear_structured_message_copies() from public, anon, authenticated, service_role;

create or replace trigger messages_clear_structured_copies after update of deleted_at, redacted_at on public.messages
  for each row when (((old.deleted_at is null) and (old.redacted_at is null)
    and ((new.deleted_at is not null) or (new.redacted_at is not null)) and (old.kind = 'message'::text)))
  execute function private.clear_structured_message_copies();

create or replace function private.redact_correlated_message_in_tx(p_message_id uuid, p_reason_code text)
returns table (
  outcome text,
  message_id uuid,
  kind text,
  entity_type text,
  entity_id uuid,
  redacted_message_count integer,
  redacted_at timestamptz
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
  v_msg public.messages%rowtype;
  v_entity_type text;
  v_entity_id uuid;
  v_ids uuid[];
  v_related uuid[];
  v_now timestamptz;
  v_count integer;
  v_placeholder constant text := '[redacted]';
  v_block constant jsonb := '{"type": "redacted", "reason": "correlated_redaction"}'::jsonb;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;
  if p_message_id is null
     or p_reason_code is null
     or p_reason_code not in ('personal_data', 'confidential', 'legal_request', 'other') then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;

  select * into v_msg from public.messages m where m.workspace_id = v_ws and m.id = p_message_id;
  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;
  if v_msg.kind = 'message' and v_msg.deleted_at is null and (v_msg.redacted_at is not null
      or v_msg.blocks @> '[{"type":"data"}]'::jsonb or exists (
        select 1 from public.message_revisions r where r.workspace_id = v_ws and r.message_id = p_message_id
          and r.previous_blocks @> '[{"type":"data"}]'::jsonb)) then
    v_entity_type := 'message';
    v_entity_id := p_message_id;
    v_ids := array[p_message_id];
    perform private.lock_facts_on_messages(v_ids);
    select * into v_msg from public.messages m where m.workspace_id = v_ws and m.id = p_message_id for no key update;
    if v_msg.deleted_at is not null then
      return query select 'not_found'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
      return;
    end if;
  else
  if v_msg.kind = 'message' then
    return query select 'not_correlated'::text, v_msg.id, v_msg.kind, null::text, null::uuid, 0, null::timestamptz;
    return;
  end if;

  v_entity_type := case
    when v_msg.kind in ('request', 'response', 'event') then 'request'
    when v_msg.kind = 'handoff' then 'handoff'
    when v_msg.kind in ('knowledge_request', 'knowledge_response') then 'knowledge_request'
    else 'approval'
  end;
  v_entity_id := coalesce(v_msg.request_id, v_msg.handoff_id, v_msg.knowledge_request_id, v_msg.approval_id);

  v_related := array(
    select m2.id
      from public.messages m2
     where m2.workspace_id = v_ws
       and m2.kind <> 'message'
       and case v_entity_type
         when 'request' then m2.request_id
         when 'handoff' then m2.handoff_id
         when 'knowledge_request' then m2.knowledge_request_id
         else m2.approval_id
       end = v_entity_id
  );
  if v_entity_type = 'handoff' then
    perform private.lock_facts_on_messages(v_related);
  end if;

  if v_entity_type = 'approval' then
    perform 1 from public.approvals a where a.workspace_id = v_ws and a.id = v_entity_id for no key update;
  elsif v_entity_type = 'request' then
    perform 1 from public.requests r where r.workspace_id = v_ws and r.id = v_entity_id for no key update;
  elsif v_entity_type = 'knowledge_request' then
    perform 1 from public.knowledge_requests k where k.workspace_id = v_ws and k.id = v_entity_id for no key update;
  else
    perform 1
      from public.artefacts a
     where a.workspace_id = v_ws
       and a.id in (select x.artefact_id from public.handoff_exports x
                     where x.workspace_id = v_ws and x.handoff_id = v_entity_id and x.artefact_id is not null)
     order by a.id
       for no key update;
    perform 1 from public.handoffs h where h.workspace_id = v_ws and h.id = v_entity_id for no key update;
    perform 1
      from public.handoff_exports x
     where x.workspace_id = v_ws
       and x.handoff_id = v_entity_id
       and x.status in ('pending', 'exporting')
     order by x.id
       for no key update;
  end if;

  if v_entity_type <> 'handoff' then
    perform private.lock_facts_on_messages(v_related);
  end if;

  select pg_catalog.array_agg(m.id order by m.id) into v_ids
    from (
      select m2.id
        from public.messages m2
       where m2.workspace_id = v_ws
         and m2.kind <> 'message'
         and m2.redacted_at is null
         and (
           (v_entity_type = 'request' and m2.request_id = v_entity_id)
           or (v_entity_type = 'handoff' and m2.handoff_id = v_entity_id)
           or (v_entity_type = 'knowledge_request' and m2.knowledge_request_id = v_entity_id)
           or (v_entity_type = 'approval' and m2.approval_id = v_entity_id)
         )
       order by m2.id
         for no key update
    ) m;

  select * into v_msg from public.messages m where m.workspace_id = v_ws and m.id = p_message_id;
  end if;
  if v_msg.redacted_at is not null then
    return query select 'already_redacted'::text, v_msg.id, v_msg.kind, v_entity_type, v_entity_id, 0, v_msg.redacted_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  perform private.begin_compliance_op('redact', v_ws);

  if v_entity_type = 'request' then
    update public.requests r set title = v_placeholder, body = v_placeholder, input = '{}'::jsonb, updated_at = v_now
     where r.workspace_id = v_ws and r.id = v_entity_id;
    update public.request_responses rr set text = v_placeholder, data = '{}'::jsonb
     where rr.workspace_id = v_ws and rr.request_id = v_entity_id;
    update public.request_transitions rt set note = null
     where rt.workspace_id = v_ws and rt.request_id = v_entity_id and rt.note is not null;
  elsif v_entity_type = 'handoff' then
    update public.handoffs h
       set title = v_placeholder, objective = v_placeholder, summary = v_placeholder, expected_result = v_placeholder,
           decisions = '[]'::jsonb, constraints = '[]'::jsonb, open_questions = '[]'::jsonb, citations = '[]'::jsonb,
           result_summary = case when h.result_summary is null then null else v_placeholder end, updated_at = v_now
     where h.workspace_id = v_ws and h.id = v_entity_id;
    update public.handoff_items hi set note = null
     where hi.workspace_id = v_ws and hi.handoff_id = v_entity_id and hi.note is not null;
    update public.handoff_transitions ht set note = null
     where ht.workspace_id = v_ws and ht.handoff_id = v_entity_id and ht.note is not null;
    update public.handoff_memories hm set note = null
     where hm.workspace_id = v_ws and hm.handoff_id = v_entity_id and hm.note is not null;
    update public.artefacts a
       set revoked_at = v_now, revoked_by_participant_id = v_actor, revoke_reason = 'correlated redaction', updated_at = v_now
     where a.workspace_id = v_ws
       and a.revoked_at is null
       and a.id in (select x.artefact_id from public.handoff_exports x
                     where x.workspace_id = v_ws and x.handoff_id = v_entity_id and x.artefact_id is not null);
    update public.handoff_exports x
       set status = 'failed',
           error_reason = 'handoff_redacted',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where x.workspace_id = v_ws
       and x.handoff_id = v_entity_id
       and x.status in ('pending', 'exporting');
  elsif v_entity_type = 'knowledge_request' then
    update public.knowledge_requests k set question = v_placeholder, purpose = v_placeholder, updated_at = v_now
     where k.workspace_id = v_ws and k.id = v_entity_id;
    update public.knowledge_responses kr
       set answer = case when kr.answer is null then null else v_placeholder end, note = null,
           sources = '[]'::jsonb, uncertainties = '{}'::text[]
     where kr.workspace_id = v_ws and kr.knowledge_request_id = v_entity_id;
  elsif v_entity_type = 'approval' then
    update public.approvals a
       set parameters = '{}'::jsonb, reason = v_placeholder, consequences = v_placeholder, updated_at = v_now
     where a.workspace_id = v_ws and a.id = v_entity_id;
    update public.approval_decisions d set note = null
     where d.workspace_id = v_ws and d.approval_id = v_entity_id and d.note is not null;
  end if;

  update public.messages m
     set blocks = case
           when m.kind in ('message','approval_request', 'approval_response') then pg_catalog.jsonb_build_array(v_block)
           else pg_catalog.jsonb_build_array(v_block, m.blocks -> 1)
         end,
         redacted_at = v_now,
         redacted_by_participant_id = v_actor
   where m.workspace_id = v_ws and m.id = any (v_ids);
  get diagnostics v_count = row_count;

  delete from public.message_mentions mm where mm.workspace_id = v_ws and mm.message_id = any (v_ids);
  delete from private.message_artefact_refs r where r.workspace_id = v_ws and r.message_id = any (v_ids);
  update public.adapter_deliveries ad set frozen_email_body = null
   where ad.workspace_id = v_ws and ad.message_id = any (v_ids) and ad.frozen_email_body is not null;

  perform private.end_compliance_op('redact', v_ws);
  perform private.record_compliance_audit(v_ws, v_actor, 'message.correlated_redacted', 'message', p_message_id,
    pg_catalog.jsonb_build_object('conversation_id', v_msg.conversation_id, 'kind', v_msg.kind,
      'entity_type', v_entity_type, 'entity_id', v_entity_id, 'reason_code', p_reason_code,
      'message_count', v_count));
  return query select 'redacted'::text, p_message_id, v_msg.kind, v_entity_type, v_entity_id, v_count, v_now;
end;
$$;

reset lock_timeout;
