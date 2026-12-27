set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.memory_records, public.handoffs in exclusive mode;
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
  select r.id
    from public.memory_records r
   where r.workspace_id = p_workspace_id
     and r.stands_on_message_ids is not null
     and (r.stands_on_message_ids && p_message_ids or r.id in (
       select v.memory_id
         from public.messages m
        cross join lateral (
          values (pg_catalog.jsonb_build_object('messageId', m.id)),
              (pg_catalog.jsonb_build_object('knowledgeRequestId', m.knowledge_request_id))
        ) as named(source)
         join public.memory_versions v
           on v.workspace_id = m.workspace_id
          and v.sources @> pg_catalog.jsonb_build_array(named.source)
        where m.workspace_id = p_workspace_id
          and m.id = any(p_message_ids)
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
  v_disputed_ids uuid[];
begin
  if v_fact_ids = '{}'::uuid[] then
    return;
  end if;
  v_disputed_ids := array(
    select c.memory_id
      from public.memory_conflicts c
     where c.workspace_id = v_workspace_id
       and c.conflicting_memory_id = any(v_fact_ids)
  );
  perform 1
    from public.memory_records r
   where r.workspace_id = v_workspace_id
     and (r.id = any(v_fact_ids || v_disputed_ids)
       or r.replaces_memory_id = any(v_fact_ids || v_disputed_ids)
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

create or replace function private.empty_facts(p_workspace_id uuid, p_fact_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_placeholder constant text := '[redacted]';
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
    returning c.memory_id, c.opened_version, c.resolution_version
  ), noted as (
    select e.memory_id, both_ends.version
      from emptied e
     cross join lateral (values (e.opened_version), (e.resolution_version)) as both_ends(version)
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
       and (r.replaces_memory_id = any(p_fact_ids) or r.id in (
         select settled.related_memory_id
           from emptied e
           join public.memory_versions settled
             on settled.workspace_id = p_workspace_id
            and settled.memory_id = e.memory_id
            and settled.version = e.resolution_version
       ))
  )
  update public.memory_versions v
     set change_reason = null
    from noted n
   where v.workspace_id = p_workspace_id
     and v.memory_id = n.memory_id
     and v.version = n.version
     and v.change_reason is not null;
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
          cross join lateral pg_catalog.jsonb_array_elements(v.sources) as source(value)
           join public.messages m
             on m.workspace_id = v.workspace_id
            and m.redacted_at is not null
            and (m.id = (source.value ->> 'messageId')::uuid
              or m.knowledge_request_id = (source.value ->> 'knowledgeRequestId')::uuid)
          where v.workspace_id = r.workspace_id
            and v.memory_id = r.id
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

drop trigger if exists handoffs_redact_files on public.handoffs;
create trigger handoffs_redact_files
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
