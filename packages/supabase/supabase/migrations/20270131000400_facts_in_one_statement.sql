set lock_timeout = '5s';

create or replace function private.open_disagreement(p_memory_id uuid)
returns table (other_memory_id uuid, other_text text, reason text)
language sql
stable
as $$
  select o.id, coalesce(o.body, o.summary, o.title, c.claim), c.reason
    from public.memory_conflicts c
    left join public.memory_records o
      on o.workspace_id = c.workspace_id
     and o.id = case when c.memory_id = p_memory_id then c.conflicting_memory_id else c.memory_id end
     and o.status in ('proposed', 'active', 'disputed')
     and (o.ends_at is null or o.ends_at > pg_catalog.now())
   where c.workspace_id = private.current_workspace_id()
     and c.status = 'open'
     and (c.memory_id = p_memory_id or (c.conflicting_memory_id = p_memory_id and o.id is not null))
   order by c.created_at desc
   limit 1
$$;

create or replace function private.author_of_text(p_memory_id uuid)
returns table (author_participant_id uuid, is_first boolean)
language sql
stable
as $$
  select v.author_participant_id, v.version = 1
    from public.memory_versions v
    left join public.memory_versions b
      on b.workspace_id = v.workspace_id
     and b.memory_id = v.memory_id
     and b.version = v.version - 1
   where v.workspace_id = private.current_workspace_id()
     and v.memory_id = p_memory_id
     and (b.version is null or (v.title, v.summary, v.body) is distinct from (b.title, b.summary, b.body))
   order by v.version desc
   limit 1
$$;

create or replace function private.describe_facts(p_memory_ids uuid[])
returns table (
  memory_id uuid,
  ends_at timestamptz,
  answer_message_id uuid,
  said_by_participant_id uuid,
  confirmed_by_participant_id uuid,
  other_memory_id uuid,
  other_text text,
  reason text
)
language sql
stable
as $$
  select r.id, r.ends_at, case when t.is_first then r.answer_message_id end, t.author_participant_id,
      r.confirmed_by_participant_id, d.other_memory_id, d.other_text, d.reason
    from public.memory_records r
   cross join lateral private.author_of_text(r.id) t
    left join lateral private.open_disagreement(r.id) d on true
   where r.workspace_id = private.current_workspace_id()
     and r.id = any(p_memory_ids)
     and (r.kind = 'fact' or d.reason is not null)
$$;

reset lock_timeout;
