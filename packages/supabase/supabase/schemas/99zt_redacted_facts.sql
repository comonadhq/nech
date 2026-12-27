set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.memory_records, public.handoffs in exclusive mode;
      lock table public.memory_versions in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

create or replace function private.compliance_scrub_columns(p_table text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_table
    when 'requests' then array['title', 'body', 'input', 'updated_at']
    when 'request_responses' then array['text', 'data']
    when 'request_transitions' then array['note']
    when 'handoffs' then array['title', 'objective', 'summary', 'expected_result', 'decisions', 'constraints',
      'open_questions', 'citations', 'result_summary', 'updated_at']
    when 'handoff_items' then array['note']
    when 'handoff_transitions' then array['note']
    when 'handoff_memories' then array['note']
    when 'knowledge_requests' then array['question', 'purpose', 'updated_at']
    when 'knowledge_responses' then array['answer', 'note', 'sources', 'uncertainties']
    when 'approvals' then array['parameters', 'reason', 'consequences', 'updated_at']
    when 'approval_decisions' then array['note']
    when 'memory_records' then array['title', 'summary', 'body', 'tags', 'knowledge_domains', 'search_vector',
      'ends_at', 'answer_key', 'stands_on_message_ids']
    when 'memory_versions' then array['title', 'summary', 'body', 'tags', 'knowledge_domains', 'sources', 'change_reason']
    when 'memory_conflicts' then array['reason', 'claim', 'resolution_note']
    when 'artefacts' then array['title', 'updated_at']
    else array[]::text[]
  end
$$;

create or replace function private.guard_artefact_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.request_id is distinct from old.request_id
     or new.source_message_id is distinct from old.source_message_id
     or new.created_by_participant_id is distinct from old.created_by_participant_id
     or new.restricted_to_participant_id is distinct from old.restricted_to_participant_id
     or new.title is distinct from old.title
     or new.description is distinct from old.description
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable artefact column cannot change' using errcode = '42501';
  end if;

  if new.latest_version_number < old.latest_version_number then
    raise exception 'artefact latest_version_number cannot decrease' using errcode = '42501';
  end if;

  if old.restricted_to_participant_id is not null
     and new.latest_version_number is distinct from old.latest_version_number then
    raise exception 'restricted artefact version history is immutable' using errcode = '42501';
  end if;

  if old.revoked_at is not null
     and (
       new.revoked_at is distinct from old.revoked_at
       or new.revoked_by_participant_id is distinct from old.revoked_by_participant_id
       or new.revoke_reason is distinct from old.revoke_reason
       or new.latest_version_number is distinct from old.latest_version_number
     ) then
    raise exception 'revoked artefact is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.redact_files_of_handoff()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('nech.compliance_op', true) is distinct from 'redact' then
    return null;
  end if;
  update public.artefacts a
     set title = 'Handoff export', updated_at = new.updated_at
   where a.workspace_id = new.workspace_id
     and a.id in (
       select x.artefact_id
         from public.handoff_exports x
        where x.workspace_id = new.workspace_id
          and x.handoff_id = new.id
          and x.artefact_id is not null
     );
  return null;
end;
$$;

create or replace function private.find_facts_of_messages(p_workspace_id uuid, p_message_ids uuid[])
returns table (fact_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with named as materialized (
    select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('messageId', m.id)) as source
      from public.messages m
     where m.workspace_id = p_workspace_id
       and m.id = any(p_message_ids)
    union
    select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('knowledgeRequestId', m.knowledge_request_id))
      from public.messages m
     where m.workspace_id = p_workspace_id
       and m.id = any(p_message_ids)
       and m.knowledge_request_id is not null
  )
  select r.id
    from public.memory_records r
   where r.workspace_id = p_workspace_id
     and r.stands_on_message_ids is not null
     and (r.stands_on_message_ids && p_message_ids or r.id in (
       select v.memory_id
         from named n
         join public.memory_versions v
           on v.workspace_id = p_workspace_id
          and v.sources @> n.source
     ) or r.answer_message_id in (
       select a.message_id
         from named n
         join public.knowledge_responses a
           on a.workspace_id = p_workspace_id
          and a.sources @> n.source
     ))
$$;

create or replace function private.lock_facts_on_messages(p_message_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_fact_ids uuid[] := array(
    select f.fact_id from private.find_facts_of_messages(v_workspace_id, p_message_ids) f
    union
    select r.id
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.answer_message_id = any(p_message_ids)
  );
begin
  if v_fact_ids = '{}'::uuid[] then
    return;
  end if;
  perform 1
    from public.memory_records r
   where r.workspace_id = v_workspace_id
     and (r.id = any(v_fact_ids)
       or r.replaces_memory_id = any(v_fact_ids)
       or r.id in (
         select v.memory_id
           from public.memory_versions v
          where v.workspace_id = v_workspace_id
            and v.related_memory_id = any(v_fact_ids)
       ))
   order by r.id::text
   for no key update;
end;
$$;

create or replace function private.lock_sources_in_tx(p_memory_id uuid, p_sources jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_message_ids uuid[] := array(
    select (s.value ->> 'messageId')::uuid
      from pg_catalog.jsonb_array_elements(p_sources) s
     where s.value ->> 'kind' = 'message'
  );
  v_question_ids uuid[] := array(
    select (s.value ->> 'knowledgeRequestId')::uuid
      from pg_catalog.jsonb_array_elements(p_sources) s
     where s.value ->> 'kind' = 'knowledge_request'
  );
begin
  if private.current_principal_kind() = 'machine' then
    perform private.lock_active_credential(v_workspace_id, private.current_credential_id());
    perform private.lock_active_connection(v_workspace_id, private.current_connection_id());
  end if;
  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = private.current_participant_id()
   for share;
  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.conversation_id from public.memory_records r
        where r.workspace_id = v_workspace_id and r.id = p_memory_id
       union
       select m.conversation_id from public.messages m
        where m.workspace_id = v_workspace_id and m.id = any(v_message_ids)
       union
       select kr.conversation_id from public.knowledge_requests kr
        where kr.workspace_id = v_workspace_id and kr.id = any(v_question_ids)
     )
   order by c.id::text
   for share;
  perform 1
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = any(v_question_ids)
   order by kr.id::text
   for share;
end;
$$;

create or replace function private.empty_facts(p_workspace_id uuid, p_fact_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_placeholder constant text := '[redacted]';
  v_disputes public.memory_conflicts[];
begin
  update public.memory_records r
     set title = v_placeholder, summary = null, body = v_placeholder, tags = '{}', knowledge_domains = '{}',
         ends_at = least(r.ends_at, pg_catalog.clock_timestamp()), stands_on_message_ids = '{}',
         answer_key = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex')
   where r.workspace_id = p_workspace_id
     and r.id = any(p_fact_ids);
  update public.memory_versions v
     set title = v_placeholder, summary = null, body = v_placeholder, tags = '{}', knowledge_domains = '{}',
         sources = '[]'::jsonb, change_reason = null
   where v.workspace_id = p_workspace_id
     and v.memory_id = any(p_fact_ids);
  with emptied as (
    update public.memory_conflicts c
       set reason = v_placeholder, claim = null, resolution_note = null
     where c.workspace_id = p_workspace_id
       and (c.memory_id = any(p_fact_ids) or c.conflicting_memory_id = any(p_fact_ids))
    returning c as dispute
  )
  select pg_catalog.array_agg(e.dispute) into v_disputes from emptied e;
  with noted as (
    select d.memory_id, both_ends.version
      from pg_catalog.unnest(v_disputes) d
     cross join lateral (values (d.opened_version), (d.resolution_version)) as both_ends(version)
    union
    select v.memory_id, v.version
      from public.memory_versions v
     where v.workspace_id = p_workspace_id
       and v.related_memory_id = any(p_fact_ids)
    union
    select r.id, yes.version
      from public.memory_records r
      join public.memory_versions yes
        on yes.workspace_id = r.workspace_id
       and yes.memory_id = r.id
       and yes.action = 'confirm'
     where r.workspace_id = p_workspace_id
       and (r.replaces_memory_id = any(p_fact_ids) or (r.id, r.replaces_memory_id) in (
         select settled.related_memory_id, settled.memory_id
           from pg_catalog.unnest(v_disputes) d
           join public.memory_versions settled
             on settled.workspace_id = p_workspace_id
            and settled.memory_id = d.memory_id
            and settled.version = d.resolution_version
       ))
  )
  update public.memory_versions v
     set change_reason = null
    from noted n
   where v.workspace_id = p_workspace_id
     and v.memory_id = n.memory_id
     and v.version = n.version
     and v.change_reason is not null;
  update public.memory_conflicts c
     set resolution_note = null
    from public.memory_versions v
   where v.workspace_id = p_workspace_id
     and v.related_memory_id = any(p_fact_ids)
     and c.workspace_id = v.workspace_id
     and c.memory_id = v.memory_id
     and c.resolution_version = v.version
     and c.resolution_note is not null;
end;
$$;

create or replace function private.empty_facts_of_redacted_sources(p_workspace_id uuid, p_fact_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_operation text := pg_catalog.current_setting('nech.compliance_op', true);
  v_is_in_redaction boolean := private.compliance_op_active('redact', p_workspace_id);
  v_fact_ids uuid[] := array(
    select r.id
      from public.memory_records r
     where r.workspace_id = p_workspace_id
       and r.id = any(p_fact_ids)
       and private.lost_its_sources(r.workspace_id, r.stands_on_message_ids)
       and exists (
         select 1
           from public.memory_versions v
          where v.workspace_id = r.workspace_id
            and v.memory_id = r.id
            and v.version = 1
            and v.sources <> '[]'::jsonb
       )
       and exists (
         select 1
           from (
             select v.sources
               from public.memory_versions v
              where v.workspace_id = r.workspace_id
                and v.memory_id = r.id
             union all
             select a.sources
               from public.knowledge_responses a
              where a.workspace_id = r.workspace_id
                and a.message_id = r.answer_message_id
           ) named
          cross join lateral pg_catalog.jsonb_array_elements(named.sources) as source(value)
           join public.messages m
             on m.workspace_id = r.workspace_id
            and m.redacted_at is not null
            and (m.id = (source.value ->> 'messageId')::uuid
              or m.knowledge_request_id = (source.value ->> 'knowledgeRequestId')::uuid)
       )
     order by r.id::text
  );
begin
  if v_fact_ids = '{}'::uuid[] then
    return;
  end if;
  if not v_is_in_redaction then
    perform private.begin_compliance_op('redact', p_workspace_id);
  end if;
  perform private.empty_facts(p_workspace_id, v_fact_ids);
  if not v_is_in_redaction then
    perform private.end_compliance_op('redact', p_workspace_id);
    perform pg_catalog.set_config('nech.compliance_op', coalesce(v_operation, ''), true);
  end if;
end;
$$;

create or replace function private.end_facts_without_source()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_claim text := pg_catalog.current_setting('nech.workspace_id', true);
  v_facts uuid[];
begin
  if (old.deleted_at is not null or new.deleted_at is null) and (old.redacted_at is not null or new.redacted_at is null) then
    return null;
  end if;
  perform pg_catalog.set_config('nech.workspace_id', new.workspace_id::text, true);
  v_facts := array(
    select r.id
      from public.memory_records r
     where r.workspace_id = new.workspace_id
       and r.stands_on_message_ids is not null
       and new.id = any(r.stands_on_message_ids)
     order by r.id::text
     for no key update
  );
  update public.memory_records r
     set ends_at = pg_catalog.clock_timestamp()
   where r.workspace_id = new.workspace_id
     and r.id = any(v_facts)
     and (r.ends_at is null or r.ends_at > pg_catalog.clock_timestamp())
     and private.lost_its_sources(r.workspace_id, r.stands_on_message_ids);
  perform private.empty_facts_of_redacted_sources(new.workspace_id, v_facts || case when new.redacted_at is not null then array(
    select f.fact_id from private.find_facts_of_messages(new.workspace_id, array[new.id]) f
  ) end);
  perform pg_catalog.set_config('nech.workspace_id', coalesce(v_workspace_claim, ''), true);
  return null;
end;
$$;

create or replace function private.empty_changed_fact()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if new.version > 1 and new.action in ('update', 'resolve') then
    perform private.empty_facts_of_redacted_sources(new.workspace_id, array[new.memory_id]);
  end if;
  return null;
end;
$$;

create or replace function private.redact_facts_of_answer()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('nech.compliance_op', true) is distinct from 'redact' then
    return null;
  end if;
  perform private.empty_facts(new.workspace_id, array(
    select r.id
      from public.memory_records r
     where r.workspace_id = new.workspace_id
       and r.conversation_id = new.conversation_id
       and r.answer_message_id = new.message_id
     order by r.id::text
     for no key update
  ));
  return null;
end;
$$;

create or replace function private.lost_its_asker(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_text_hash text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  with mine as materialized (
    select private.side_of(p_agent_participant_id) as ids
  )
  select exists (
    select 1
      from mine
      join private.pending_answers pa
        on pa.workspace_id = private.current_workspace_id()
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = any(mine.ids)
       and pa.status in ('ended', 'waiting')
       and pa.replaced_by_message_id is null
       and (pa.answer_hash = p_text_hash or p_text_hash = any(pa.other_hashes))
      left join public.knowledge_requests kr
        on kr.workspace_id = pa.workspace_id
       and kr.id = pa.knowledge_request_id
     cross join lateral (
       select case pa.status when 'ended' then pa.decided_at else coalesce(kr.expires_at, pa.expires_at) end as ended_at,
           coalesce(kr.requester_participant_id, pa.reply_to_participant_id) as asker_id
     ) word
     where word.ended_at <= pg_catalog.clock_timestamp()
       and word.ended_at > pg_catalog.clock_timestamp() - interval '7 days'
       and private.side_in_chat(word.asker_id, pa.conversation_id) = '{}'::uuid[]
       and not exists (
         select 1 from private.pending_answers newer
          where newer.workspace_id = pa.workspace_id
            and newer.knowledge_request_id = pa.knowledge_request_id
            and newer.created_at > pa.created_at
            and newer.answer_hash <> p_text_hash
       )
       and not exists (
         select 1 from public.knowledge_responses r
          where r.workspace_id = pa.workspace_id
            and r.knowledge_request_id = pa.knowledge_request_id
            and r.outcome in ('answered', 'partial')
            and r.created_at < pg_catalog.transaction_timestamp()
       )
       and not exists (
         select 1 from private.pending_answers later
          where later.workspace_id = pa.workspace_id
            and later.conversation_id = pa.conversation_id
            and later.status in ('sent', 'changed')
            and later.decided_at > pa.created_at
            and private.is_decision_of(later, mine.ids)
            and (private.did_words_go_out(later, p_text_hash)
              or (p_text_hash = private.hash_message_content('[]'::jsonb, pa.artefact_version_ids)
                and later.artefact_version_ids @> pa.artefact_version_ids))
       )
       and exists (
         select 1 from public.conversation_members reader
          where reader.workspace_id = pa.workspace_id
            and reader.conversation_id = pa.conversation_id
            and reader.revoked_at is null
            and not reader.participant_id = any(mine.ids)
            and private.side_in_chat(reader.participant_id, pa.conversation_id) <> '{}'::uuid[]
       )
  )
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
     and (private.text_of_message(v_message.blocks) <> '' or exists (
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
  if (case when private.text_of_message(v_message.blocks) <> ''
        then private.was_replaced(v_message.sender_participant_id, v_message.conversation_id, v_content_hash)
        else private.lost_its_asker(v_message.sender_participant_id, v_message.conversation_id, v_content_hash)
      end) then
    raise exception 'message_waits_for_person:%:next:%', v_message.sender_participant_id,
      case when v_scope = 'new' then ':same_words' end using errcode = 'NB403';
  end if;
  return new;
end;
$$;

grant create on schema private to nech_compliance_writer, nech_memory_writer;
alter function private.redact_files_of_handoff() owner to nech_compliance_writer;
alter function private.empty_facts(uuid, uuid[]) owner to nech_compliance_writer;
alter function private.empty_facts_of_redacted_sources(uuid, uuid[]) owner to nech_compliance_writer;
alter function private.find_facts_of_messages(uuid, uuid[]) owner to nech_compliance_writer;
alter function private.empty_changed_fact() owner to nech_memory_writer;
revoke create on schema private from nech_compliance_writer, nech_memory_writer;

revoke all on function
  private.redact_files_of_handoff(),
  private.empty_facts(uuid, uuid[]),
  private.empty_facts_of_redacted_sources(uuid, uuid[]),
  private.find_facts_of_messages(uuid, uuid[]),
  private.empty_changed_fact()
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant execute on function private.find_facts_of_messages(uuid, uuid[]) to nech_memory_writer;
grant execute on function private.empty_facts_of_redacted_sources(uuid, uuid[]) to nech_memory_writer;
grant execute on function private.lost_its_sources(uuid, uuid[]) to nech_compliance_writer;
grant update (title) on table public.artefacts to nech_compliance_writer;

create or replace trigger handoffs_redact_files
  after update of title on public.handoffs
  for each row
  execute function private.redact_files_of_handoff();

drop trigger if exists memory_versions_empty_changed_fact on public.memory_versions;
create constraint trigger memory_versions_empty_changed_fact
  after insert on public.memory_versions
  deferrable initially deferred
  for each row
  execute function private.empty_changed_fact();

do $$
declare
  v_older record;
begin
  for v_older in
    select lost.workspace_id, pg_catalog.array_agg(lost.fact_id) filter (where lost.fact_id is not null) as fact_ids
      from (
        select r.workspace_id, r.id as fact_id
          from public.memory_records r
         where r.stands_on_message_ids is not null
           and private.lost_its_sources(r.workspace_id, r.stands_on_message_ids)
        union all
        select h.workspace_id, null
          from public.handoffs h
         where h.title = '[redacted]'
      ) lost
     group by lost.workspace_id
  loop
    perform pg_catalog.set_config('nech.workspace_id', v_older.workspace_id::text, true);
    perform private.empty_facts_of_redacted_sources(v_older.workspace_id, coalesce(v_older.fact_ids, '{}'));
    perform private.begin_compliance_op('redact', v_older.workspace_id);
    update public.handoffs h set title = h.title where h.workspace_id = v_older.workspace_id and h.title = '[redacted]';
    perform private.end_compliance_op('redact', v_older.workspace_id);
  end loop;
  perform pg_catalog.set_config('nech.workspace_id', '', true);
end $$;

reset lock_timeout;
