set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.message_mentions, private.pending_answers in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

alter table private.pending_answers
  add column if not exists came_as_reply boolean not null default false,
  add column if not exists replaced_by_message_id uuid,
  add column if not exists more_keys text[] not null default '{}'::text[],
  add column if not exists other_hashes text[] not null default '{}'::text[],
  add column if not exists reached_participant_ids uuid[],
  add column if not exists held_for_message_ids uuid[] not null default '{}'::uuid[];

create or replace function private.share_notices_in_thread(p_conversation_id uuid, p_thread_root_message_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with thread as materialized (
    select m.id, m.workspace_id, m.conversation_id, m.sender_participant_id, m.idempotency_key
      from public.messages m
     where m.workspace_id = private.current_workspace_id()
       and m.conversation_id = p_conversation_id
       and m.thread_root_message_id = p_thread_root_message_id
     order by m.sequence
  )
  select coalesce(pg_catalog.array_agg(m.id), '{}'::uuid[])
    from thread m
   where m.idempotency_key like 'share-notice:%'
     and exists (
       select 1 from public.invitations i
        where i.workspace_id = m.workspace_id
          and i.conversation_id = m.conversation_id
          and i.created_by_participant_id = m.sender_participant_id
          and 'share-notice:' || i.id::text = m.idempotency_key
     )
$$;

create or replace function private.pending_message_blocker(p_pending_answer_id uuid)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select coalesce(
      case when c.kind = 'dm' then blocker.reason else nullif(blocker.reason, 'asker_left') end,
      case when exists (
        select 1 from public.messages root
         where root.workspace_id = pa.workspace_id
           and root.id = pa.thread_root_message_id
           and root.deleted_at is not null
      ) then 'thread_gone' end,
      case when pg_catalog.cardinality(pa.artefact_version_ids) <> (
        select count(*) from private.describe_artefact_versions(pa.artefact_version_ids, '{}'::uuid[])
      ) then 'file_gone' end)
    from private.pending_answers pa
    join public.conversations c
      on c.workspace_id = pa.workspace_id
     and c.id = pa.conversation_id
   cross join lateral (select private.pending_answer_blocker(
     pa.conversation_id, pa.agent_participant_id, pa.reply_to_participant_id) as reason) blocker
   where pa.workspace_id = private.current_workspace_id()
     and pa.id = p_pending_answer_id
$$;

create or replace function private.list_held_texts_in_tx(p_limit integer)
returns table (
  held_text_id uuid,
  form text,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  is_archived boolean,
  agent_participant_id uuid,
  asker_participant_id uuid,
  title text,
  origin_message_id uuid,
  waits_since timestamptz,
  closes_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select pa.id, case when pa.knowledge_request_id is null then 'message' else 'answer' end,
      c.id, c.kind, ch.slug, ch.name, c.archived_at is not null,
      pa.agent_participant_id, case
        when kr.id is not null then kr.requester_participant_id
        when c.kind <> 'dm' and private.pending_answer_blocker(
          pa.conversation_id, pa.agent_participant_id, pa.reply_to_participant_id) = 'asker_left'
          then pa.agent_participant_id
        else pa.reply_to_participant_id
      end,
      pg_catalog.left(coalesce(kr.question, asked.question, private.text_of_message(said.blocks)), 121),
      coalesce(kr.origin_message_id, pa.thread_root_message_id, said.thread_root_message_id, said.id),
      pa.created_at, coalesce(kr.expires_at, pa.expires_at)
    from public.participants viewer
    join public.participants ai
      on ai.workspace_id = viewer.workspace_id
     and ai.kind in ('agent', 'service')
     and ai.revoked_at is null
     and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
    join private.pending_answers pa
      on pa.workspace_id = ai.workspace_id
     and pa.agent_participant_id = ai.id
     and pa.status = 'waiting'
    join public.conversations c
      on c.workspace_id = pa.workspace_id
     and c.id = pa.conversation_id
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
    left join public.knowledge_requests kr
      on kr.workspace_id = pa.workspace_id
     and kr.id = pa.knowledge_request_id
    left join public.messages said
      on said.workspace_id = pa.workspace_id
     and said.id = pa.reply_to_message_id
     and said.deleted_at is null
    left join public.knowledge_requests asked
      on asked.workspace_id = said.workspace_id
     and asked.id = said.knowledge_request_id
     and asked.origin_message_id = said.id
   where private.current_principal_kind() = 'human'
     and private.current_auth_mode() = 'jwt'
     and private.is_active_principal()
     and viewer.workspace_id = private.current_workspace_id()
     and viewer.id = private.current_participant_id()
     and coalesce(kr.status, 'open') = 'open'
     and coalesce(kr.expires_at, pa.expires_at) > pg_catalog.clock_timestamp()
   order by pa.created_at desc, pa.id
   limit least(greatest(coalesce(p_limit, 1), 1), 501)
$$;

create or replace function private.find_replaced_reply(
  p_conversation_id uuid,
  p_agent_participant_id uuid,
  p_idempotency_key text
)
returns setof private.pending_answers
language sql
stable
set search_path = ''
as $$
  select pa.*
    from private.pending_answers pa
   where pa.workspace_id = private.current_workspace_id()
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = p_agent_participant_id
     and p_idempotency_key = any(pa.more_keys || pa.idempotency_key)
     and pa.came_as_reply
     and pa.status = 'ended'
     and (pa.replaced_by_message_id is not null or exists (
       select 1 from private.pending_answers newer
        where newer.workspace_id = pa.workspace_id
          and newer.knowledge_request_id = pa.knowledge_request_id
          and newer.created_at > pa.created_at
          and newer.idempotency_key <> pa.idempotency_key
     ) or exists (
       select 1 from public.knowledge_responses r
        where r.workspace_id = pa.workspace_id
          and r.knowledge_request_id = pa.knowledge_request_id
          and r.idempotency_key <> pa.idempotency_key
     ))
   order by pa.created_at desc
   limit 1
$$;

create or replace function private.find_reply_to_question(
  p_conversation_id uuid,
  p_question_message_id uuid,
  p_asker_participant_id uuid,
  p_asked_participant_id uuid,
  p_before timestamptz
)
returns table (message_id uuid, text text, posted_at timestamptz, later_message_id uuid)
language sql
stable
as $$
  with notices as materialized (
    select private.share_notices_in_thread(p_conversation_id, p_question_message_id) as ids
  ), thread as not materialized (
    select m.id, m.sequence, m.sender_participant_id, m.posted_at, private.text_of_message(m.blocks) as text
      from public.messages m
     where m.workspace_id = private.current_workspace_id()
       and m.conversation_id = p_conversation_id
       and m.thread_root_message_id = p_question_message_id
       and m.sender_participant_id in (p_asked_participant_id, p_asker_participant_id)
       and m.kind = 'message'
       and m.deleted_at is null
       and m.id <> all ((select n.ids from notices n)::uuid[])
  ), first_reply as (
    select t.sequence
      from thread t
     where t.sender_participant_id = p_asked_participant_id
       and t.posted_at < p_before
       and t.text <> ''
     order by t.sequence
     limit 1
  ), next_of_asker as (
    select min(t.sequence) as sequence
      from thread t
      join first_reply f on t.sequence > f.sequence
     where t.sender_participant_id = p_asker_participant_id
  ), answer as (
    select t.id, t.text, t.posted_at, t.sequence
      from thread t
     where t.sender_participant_id = p_asked_participant_id
       and t.posted_at < p_before
       and t.text <> ''
       and t.sequence < coalesce((select n.sequence from next_of_asker n), 9223372036854775807)
     order by t.sequence desc
     limit 1
  )
  select a.id, a.text, a.posted_at, (
      select t.id
        from thread t
       where t.sender_participant_id = p_asked_participant_id
         and t.sequence > a.sequence
         and t.text <> ''
       order by t.sequence desc
       limit 1
    )
    from answer a
$$;

create or replace function private.side_of(p_participant_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when pg_catalog.bool_or(other.revoked_at is null) then pg_catalog.array_agg(other.id) else '{}'::uuid[] end
    from public.participants me
    join public.participants other
      on other.workspace_id = me.workspace_id
     and (other.id = me.id or (
       me.kind in ('human', 'agent')
       and other.kind in ('human', 'agent')
       and case other.kind when 'human' then other.id else other.owner_participant_id end
         = case me.kind when 'human' then me.id else me.owner_participant_id end
     ))
   where me.workspace_id = private.current_workspace_id()
     and me.id = p_participant_id
$$;

create or replace function private.side_in_chat(p_participant_id uuid, p_conversation_id uuid)
returns uuid[]
language sql
volatile
security definer
set search_path = ''
as $$
  select case
      when p.kind <> 'external_contact' or p.id in (select private.guests_in_chat(p_conversation_id))
        then private.side_of(p.id)
      else '{}'::uuid[]
    end
    from public.participants p
   where p.workspace_id = private.current_workspace_id()
     and p.id = p_participant_id
$$;

create or replace function private.early_reply_at(p_question_id uuid)
returns timestamptz
language sql
volatile
security definer
set search_path = ''
as $$
  select reply.posted_at
    from public.knowledge_requests kr
   cross join lateral private.find_reply_to_question(
     kr.conversation_id, kr.origin_message_id, kr.requester_participant_id, kr.recipient_participant_id, kr.expires_at) reply
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_question_id
     and kr.status in ('open', 'expired')
     and not exists (
       select 1 from public.knowledge_responses r
        where r.workspace_id = kr.workspace_id
          and r.knowledge_request_id = kr.id
     )
$$;

create or replace function private.hash_words(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.btrim(pg_catalog.regexp_replace(p_text, '\s+', ' ', 'g')), 'UTF8')), 'hex')
$$;

create or replace function private.hash_message_text(p_blocks jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select private.hash_words(private.text_of_message(p_blocks))
$$;

create or replace function private.hashes_of(p_texts text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(distinct private.hash_words(said.words)), '{}'::text[])
    from pg_catalog.unnest(p_texts) as said(words)
   where said.words <> ''
$$;

create or replace function private.other_words_of(p_answer text, p_note text, p_uncertainties text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  with parts as (
    select said.part
      from pg_catalog.unnest(p_note || p_uncertainties) as said(part)
     where said.part <> ''
  )
  select coalesce(pg_catalog.array_agg(words.text), '{}'::text[])
    from (
      select p.part as text from parts p
      union all
      select p_answer || ' ' || p.part from parts p where p_answer <> ''
      union all
      select pg_catalog.array_to_string(p_answer || (p_note || p_uncertainties), ' ')
       where exists (select 1 from parts)
    ) words
$$;

create or replace function private.other_hashes_of(p_answer text, p_note text, p_uncertainties text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select private.hashes_of(private.other_words_of(p_answer, p_note, p_uncertainties))
$$;

create or replace function private.hash_words_of_pending_answer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.answer <> '' then
    new.answer_hash := private.hash_words(new.answer);
  end if;
  new.other_hashes := private.other_hashes_of(new.answer, new.note, new.uncertainties);
  return new;
end;
$$;

drop trigger if exists pending_answers_hash_words on private.pending_answers;
create trigger pending_answers_hash_words
  before insert on private.pending_answers
  for each row execute function private.hash_words_of_pending_answer();

update private.pending_answers
   set answer_hash = case when answer <> '' then private.hash_words(answer) else answer_hash end,
       other_hashes = private.other_hashes_of(answer, note, uncertainties)
 where status = 'waiting';

create or replace function private.title_of_card(p_request_id uuid, p_handoff_id uuid)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select coalesce(
    (select r.title from public.requests r
      where r.workspace_id = private.current_workspace_id() and r.id = p_request_id),
    (select h.title from public.handoffs h
      where h.workspace_id = private.current_workspace_id() and h.id = p_handoff_id))
$$;

create or replace function private.consequences_of_card(p_approval_id uuid)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select a.consequences
    from public.approvals a
   where a.workspace_id = private.current_workspace_id()
     and a.id = p_approval_id
$$;

create or replace function private.words_of_card(
  p_kind text,
  p_blocks jsonb,
  p_request_id uuid,
  p_handoff_id uuid,
  p_approval_id uuid
)
returns text[]
language sql
volatile
security definer
set search_path = ''
as $$
  select case
      when p_kind = 'approval_request' then array[card.text, private.consequences_of_card(p_approval_id)]
      when p_kind = 'knowledge_request' then array[card.words]
      when p_kind = 'request' or card.text like 'Handoff: %' then array[card.words, titled.title, step.note]
      else array[step.note]
    end
    from (select private.text_of_message(p_blocks) as text) said
   cross join lateral (
     select said.text, pg_catalog.substr(said.text, pg_catalog.strpos(said.text, ': ') + 2) as words
   ) card
   cross join lateral (select private.title_of_card(p_request_id, p_handoff_id) as title) titled
   cross join lateral (select pg_catalog.substr(card.words, pg_catalog.char_length(titled.title) + 1) as note) step
$$;

create or replace function private.is_text_about(p_held private.pending_answers, p_question_id uuid, p_origin_message_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_held.knowledge_request_id = p_question_id
    or p_origin_message_id in (p_held.thread_root_message_id, p_held.reply_to_message_id, p_held.causation_id)
    or p_origin_message_id = any(p_held.held_for_message_ids)
    or exists (
      select 1 from public.messages place
       where place.workspace_id = p_held.workspace_id
         and place.id in (p_held.thread_root_message_id, p_held.causation_id)
         and place.knowledge_request_id = p_question_id
    )
$$;

create or replace function private.is_decision_of(p_held private.pending_answers, p_side uuid[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_held.decided_by_participant_id = any(p_side)
    or (p_side = array[p_held.agent_participant_id])
$$;

create or replace function private.did_words_go_out(p_held private.pending_answers, p_text_hash text)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select case p_held.status
      when 'sent' then p_held.answer_hash = p_text_hash or p_text_hash = any(p_held.other_hashes)
      when 'changed' then exists (
        select 1 from public.messages m
         where m.workspace_id = p_held.workspace_id
           and m.id = p_held.message_id
           and private.hash_message_text(m.blocks) = p_text_hash
      ) or exists (
        select 1 from public.knowledge_responses r
         where r.workspace_id = p_held.workspace_id
           and r.knowledge_request_id = p_held.knowledge_request_id
           and private.hash_words(r.answer) = p_text_hash
      )
      else false
    end
$$;

create or replace function private.has_open_no(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_text_hash text,
  p_question_id uuid,
  p_status text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  with mine as materialized (
    select private.side_of(p_agent_participant_id) as ids
  ), last_yes as materialized (
    select pg_catalog.max(later.decided_at) as at
      from mine
      join private.pending_answers later
        on later.workspace_id = private.current_workspace_id()
       and later.conversation_id = p_conversation_id
       and later.decided_at > pg_catalog.clock_timestamp() - interval '7 days'
       and (later.status = 'changed' or (later.status = 'sent'
         and (later.answer_hash = p_text_hash or p_text_hash = any(later.other_hashes))))
     where private.is_decision_of(later, mine.ids)
       and private.did_words_go_out(later, p_text_hash)
  )
  select exists (
    select 1
      from mine
      join private.pending_answers pa
        on pa.workspace_id = private.current_workspace_id()
       and pa.conversation_id = p_conversation_id
       and pa.status = p_status
       and pa.decided_at > pg_catalog.clock_timestamp() - interval '7 days'
       and (pa.answer_hash = p_text_hash or p_text_hash = any(pa.other_hashes))
     where private.is_decision_of(pa, mine.ids)
       and not private.did_words_go_out(pa, p_text_hash)
       and (p_question_id is null or exists (
         select 1 from public.knowledge_requests kr
          where kr.workspace_id = pa.workspace_id
            and kr.id = p_question_id
            and private.is_text_about(pa, kr.id, kr.origin_message_id)
       ))
       and pa.decided_at >= coalesce((select yes_word.at from last_yes yes_word), pa.decided_at)
  )
$$;

create or replace function private.was_refused(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_text_hash text,
  p_question_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.has_open_no(p_agent_participant_id, p_conversation_id, p_text_hash, p_question_id, 'refused')
$$;

create or replace function private.was_replaced(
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
  select private.has_open_no(p_agent_participant_id, p_conversation_id, p_text_hash, null, 'changed')
$$;

create or replace function private.came_as_reply(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = private.current_workspace_id()
       and pa.knowledge_request_id = p_question_id
       and pa.came_as_reply
       and pa.status in ('sent', 'changed', 'refused')
  )
$$;

create or replace function private.find_waiting_words(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_text_hash text
)
returns table (question_id uuid, reply_to_participant_id uuid, reply_reason text, reply_to_message_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  select pa.knowledge_request_id, pa.reply_to_participant_id, pa.reply_reason, pa.reply_to_message_id
    from private.pending_answers pa
    left join public.knowledge_requests kr
      on kr.workspace_id = pa.workspace_id
     and kr.id = pa.knowledge_request_id
   where pa.workspace_id = private.current_workspace_id()
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = any(private.side_of(p_agent_participant_id))
     and pa.status = 'waiting'
     and coalesce(pa.expires_at, kr.expires_at) > pg_catalog.clock_timestamp()
     and (pa.answer_hash = p_text_hash or p_text_hash = any(pa.other_hashes))
   order by pa.created_at, pa.id
$$;

create or replace function private.does_wait(p_held private.pending_answers)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select case
      when p_held.knowledge_request_id is null then p_held.expires_at > pg_catalog.clock_timestamp()
      else exists (
        select 1 from public.knowledge_requests kr
         where kr.workspace_id = p_held.workspace_id
           and kr.id = p_held.knowledge_request_id
           and kr.status = 'open'
           and kr.expires_at > pg_catalog.clock_timestamp()
      )
    end
$$;

create or replace function private.find_held_file(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_artefact_version_ids uuid[]
)
returns table (reply_to_participant_id uuid, reply_reason text, reply_to_message_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  with held as materialized (
    select pa.status, pa.decided_at, pa.created_at, pa.artefact_version_ids, pa.reply_to_participant_id,
        pa.reply_reason, pa.reply_to_message_id
      from private.pending_answers pa
     cross join (select private.side_of(p_agent_participant_id) as ids offset 0) mine
     where pa.workspace_id = private.current_workspace_id()
       and pa.conversation_id = p_conversation_id
       and pa.artefact_version_ids && p_artefact_version_ids
       and case pa.status
         when 'waiting' then pa.agent_participant_id = any(mine.ids) and pa.expires_at > pg_catalog.clock_timestamp()
         else pa.decided_at > pg_catalog.clock_timestamp() - interval '7 days' and private.is_decision_of(pa, mine.ids)
       end
  )
  select h.reply_to_participant_id, h.reply_reason, h.reply_to_message_id
    from held h
   cross join pg_catalog.unnest(p_artefact_version_ids) as file(id)
   where file.id = any(h.artefact_version_ids)
     and (h.status = 'waiting' or (h.status = 'refused' and not exists (
       select 1 from held yes_word
        where yes_word.status in ('sent', 'changed')
          and yes_word.decided_at > h.decided_at
          and file.id = any(yes_word.artefact_version_ids)
     )))
   order by h.created_at
   limit 1
$$;

create or replace function private.has_refused_words(
  p_conversation_id uuid,
  p_texts text[],
  p_question_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.current_principal_kind() = 'machine' and exists (
    select 1 from pg_catalog.unnest(p_texts) as said(words)
     where said.words is not null
       and private.was_refused(
         private.current_participant_id(), p_conversation_id, private.hash_words(said.words), p_question_id)
  )
$$;

create or replace function private.questions_that_hold(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_reached_participant_ids uuid[],
  p_mentioned_participant_ids uuid[]
)
returns table (asker_participant_id uuid, is_own_side boolean, origin_message_id uuid, reason text)
language sql
volatile
security definer
set search_path = ''
as $$
  with mine as materialized (
    select s.ids, array(
        select p.id from public.participants p
         where p.workspace_id = private.current_workspace_id() and p.id = any(s.ids) and p.kind in ('agent', 'service')) as ai_ids
      from (select private.side_of(p_agent_participant_id) as ids) s
  ), recent as materialized (
    select kr.id, kr.requester_participant_id as asker_id, kr.recipient_participant_id as asked_id, kr.origin_message_id,
        kr.status, kr.created_at, kr.expires_at, kr.terminal_at
      from mine
      join public.knowledge_requests kr
        on kr.workspace_id = private.current_workspace_id()
       and kr.conversation_id = p_conversation_id
       and kr.recipient_participant_id = any(mine.ai_ids)
       and least(kr.terminal_at, kr.expires_at) > pg_catalog.clock_timestamp() - interval '7 days'
  ), askers as materialized (
    select one.id, one.id = any(mine.ids) as is_own,
        case when one.id = any(mine.ids) then array[one.id] else private.side_in_chat(one.id, p_conversation_id) end as side
      from (select distinct r.asker_id as id from recent r) one
     cross join mine
  ), reached as materialized (
    select a.id, a.is_own, a.side
      from askers a
     where case when a.is_own then a.id = any(p_mentioned_participant_ids) else a.side && p_reached_participant_ids end
  ), candidates as materialized (
    select r.*, a.is_own
      from recent r
      join reached a on a.id = r.asker_id and a.side <> '{}'::uuid[]
  ), held as materialized (
    select pa.knowledge_request_id, pa.status, pa.decided_at, pa.expires_at, pa.reply_to_participant_id, pa.reached_participant_ids,
        pa.held_for_message_ids || pa.reply_to_message_id as held_for_message_ids,
        array[pa.thread_root_message_id, pa.causation_id] as places
      from mine
      join private.pending_answers pa
        on pa.workspace_id = private.current_workspace_id()
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = any(mine.ids)
     where exists (select 1 from candidates)
       and (pa.status = 'waiting' or (pa.status = 'ended' and pa.replaced_by_message_id is null)
         or (pa.status <> 'ended' and pa.decided_at >= (select min(c.created_at) from candidates c)))
  ), parts as (
    select c.id, c.asker_id, c.asked_id, c.origin_message_id, c.status, c.expires_at, c.terminal_at, c.is_own,
        null::timestamptz as stored_at, null::boolean as is_full, null::boolean as is_by_itself,
        null::text as held_status, null::timestamptz as held_at
      from candidates c
    union all
    select k.knowledge_request_id, null, null, null, null, null, null, null,
        k.created_at, k.outcome in ('answered', 'partial'), k.decided_by_participant_id is null, null, null
      from public.knowledge_responses k
     where k.workspace_id = private.current_workspace_id()
       and k.knowledge_request_id = any(array(select c.id from candidates c))
    union all
    select h.knowledge_request_id, null, null, null, null, null, null, null, null, null, null, h.status, h.decided_at
      from held h
     where h.knowledge_request_id is not null
  ), questions as (
    select p.id, p.asker_id, p.asked_id, p.origin_message_id, p.status, p.expires_at, p.terminal_at, p.is_own,
        max(p.stored_at) over same as stored_at,
        max(p.stored_at) filter (where p.is_full) over same as answered_at,
        max(p.stored_at) filter (where p.is_full and p.is_by_itself) over same as permitted_at,
        coalesce(pg_catalog.bool_or(p.held_status = 'waiting') over same, false) as has_waiting,
        max(p.held_at) filter (where p.held_status in ('sent', 'changed')) over same as yes_at,
        max(p.held_at) filter (where p.held_status = 'refused') over same as no_at,
        max(p.held_at) filter (where p.held_status = 'ended') over same as over_at
      from parts p
    window same as (partition by p.id)
  ), asked as materialized (
    select q.id, q.asker_id, q.origin_message_id, q.is_own, q.answered_at, q.permitted_at, reply.at as replied_at, now_open.is_so as is_open,
        least(q.terminal_at, q.expires_at, reply.at) as ended_at,
        q.has_waiting and now_open.is_so as waits, q.yes_at, q.no_at,
        case when q.has_waiting and not now_open.is_so then q.expires_at
          when q.over_at is not null then least(q.over_at, q.expires_at) end as over_at
      from questions q
     cross join lateral (select q.status = 'open' and q.expires_at > pg_catalog.clock_timestamp() as is_so) now_open
      left join lateral (
        select early.posted_at as at
          from private.find_reply_to_question(
            p_conversation_id, q.origin_message_id, q.asker_id, q.asked_id, q.expires_at) early
         where q.status in ('open', 'expired')
           and q.stored_at is null
      ) reply on true
     where q.asker_id is not null
  ), texts as materialized (
    select h.reply_to_participant_id as reply_to_id, h.reached_participant_ids, h.held_for_message_ids, h.places, word.is_waiting,
        case when h.status in ('sent', 'changed') then h.decided_at end as yes_at,
        case when h.status = 'refused' then h.decided_at end as no_at,
        case when h.status in ('waiting', 'ended') and not word.is_waiting then least(h.decided_at, h.expires_at) end as over_at
      from held h
     cross join lateral (select h.status = 'waiting' and h.expires_at > pg_catalog.clock_timestamp() as is_waiting) word
     where h.knowledge_request_id is null
  ), sides as materialized (
    select a.id as asker_id, pg_catalog.bool_or(w.waits) as waits, max(w.yes_at) as yes_at, max(w.no_at) as no_at, max(w.over_at) as over_at
      from reached a
      join (
        select q.asker_id as to_id, null::uuid[] as reached_ids, q.waits, q.yes_at, q.no_at, q.over_at from asked q
        union all
        select t.reply_to_id, t.reached_participant_ids, t.is_waiting, t.yes_at, t.no_at, t.over_at from texts t
      ) w on case when w.reached_ids is null then w.to_id = any(a.side) else w.reached_ids && a.side end
     where not a.is_own
     group by a.id
  ), marks as (
    select coalesce(q.origin_message_id, q.id) as message_id, true as is_place, q.id as question_id,
        null::boolean as waits, null::timestamptz as yes_at, null::timestamptz as no_at, null::timestamptz as over_at
      from asked q
    union all
    select q.origin_message_id, false, q.id, null, null, null, null from asked q
    union all
    select m.id, true, m.knowledge_request_id, null, null, null, null
      from public.messages m
     where m.workspace_id = private.current_workspace_id()
       and m.knowledge_request_id = any(array(select q.id from asked q))
    union all
    select place.id, true, null, t.is_waiting, t.yes_at, t.no_at, t.over_at
      from texts t cross join lateral pg_catalog.unnest(t.places) as place(id)
     where place.id is not null
    union all
    select origin.id, false, null, t.is_waiting, t.yes_at, t.no_at, t.over_at
      from texts t cross join lateral pg_catalog.unnest(t.held_for_message_ids) as origin(id)
     where origin.id is not null
  ), at_message as (
    select k.question_id, k.is_place, pg_catalog.bool_or(k.waits) over same as waits, max(k.yes_at) over same as yes_at,
        max(k.no_at) over same as no_at, max(k.over_at) over same as over_at
      from marks k
    window same as (partition by k.message_id, k.is_place)
  ), at_question as materialized (
    select k.question_id as id, pg_catalog.bool_or(k.waits) as waits, max(k.yes_at) filter (where k.is_place) as yes_at,
        max(k.yes_at) filter (where not k.is_place) as held_yes_at, max(k.no_at) as no_at, max(k.over_at) as over_at
      from at_message k
     where k.question_id is not null
     group by k.question_id
  ), all_words as (
    select q.id, q.asker_id, q.origin_message_id, q.is_own, q.answered_at, q.permitted_at, q.replied_at, q.is_open, q.ended_at,
        q.waits, q.yes_at, null::timestamptz as held_yes_at, q.no_at, q.over_at
      from asked q
    union all
    select k.id, null, null, null, null, null, null, null, null, k.waits, k.yes_at, k.held_yes_at, k.no_at, k.over_at
      from at_question k
  ), judged as (
    select w.id, w.asker_id, w.origin_message_id, w.is_own, w.answered_at, w.permitted_at, w.replied_at, w.is_open, w.ended_at,
        coalesce(pg_catalog.bool_or(w.waits) over same, false) as waits, max(w.yes_at) over same as yes_at,
        max(w.held_yes_at) over same as held_yes_at, max(w.no_at) over same as no_at, max(w.over_at) over same as over_at
      from all_words w
    window same as (partition by w.id)
  )
  select q.asker_id, q.is_own, q.origin_message_id,
      case when q.is_open or q.replied_at is not null then 'question' else 'no_answer' end
    from judged q
    left join sides side on side.asker_id = q.asker_id
   cross join lateral (
     select greatest(q.yes_at, q.permitted_at, case when q.held_yes_at >= q.ended_at then q.held_yes_at end,
           case when side.yes_at >= q.ended_at then side.yes_at end) as yes_at,
         greatest(q.no_at, case when side.no_at >= q.ended_at then side.no_at end,
           case when q.answered_at is null then greatest(q.over_at, case when side.over_at >= q.ended_at then side.over_at end) end) as no_at
   ) last_word
   where q.asker_id is not null
     and q.ended_at > pg_catalog.clock_timestamp() - interval '7 days'
     and (q.waits
       or coalesce(side.waits, false)
       or last_word.no_at > coalesce(last_word.yes_at, '-infinity')
       or ((q.is_open or not q.is_own) and last_word.yes_at is null and last_word.no_at is null)
       or (q.is_open and q.replied_at is null))
$$;

create or replace function private.find_open_question(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_thread_root_message_id uuid,
  p_causation_id uuid,
  p_mentioned_participant_ids uuid[]
)
returns table (question_id uuid, state text)
language sql
volatile
security definer
set search_path = ''
as $$
  with may_answer as materialized (
    select private.current_principal_kind() is distinct from 'machine' or private.has_scope('knowledge:write') as is_so
  ), place as materialized (
    select exists (
        select 1 from public.knowledge_requests here
         where here.workspace_id = private.current_workspace_id()
           and here.conversation_id = p_conversation_id
           and here.origin_message_id = p_thread_root_message_id
      ) as is_below_a_question,
      exists (
        select 1 from public.conversations c
         where c.workspace_id = private.current_workspace_id()
           and c.id = p_conversation_id
           and c.kind = 'dm'
      ) as is_direct,
      (select cause.knowledge_request_id from public.messages cause
        where cause.workspace_id = private.current_workspace_id() and cause.id = p_causation_id) as cause_question_id,
      (select cause.sender_participant_id from public.messages cause
        where cause.workspace_id = private.current_workspace_id() and cause.id = p_causation_id) as cause_sender_id
  ), open as materialized (
    select kr.id, kr.requester_participant_id as asker_id, kr.origin_message_id, kr.created_at, kr.expires_at
      from may_answer
      join public.knowledge_requests kr on may_answer.is_so
     where kr.workspace_id = private.current_workspace_id()
       and kr.conversation_id = p_conversation_id
       and kr.recipient_participant_id = p_agent_participant_id
       and kr.status = 'open'
       and kr.expires_at > pg_catalog.clock_timestamp()
  ), askers as materialized (
    select one.id, private.participant_side(p_agent_participant_id, one.id) = 'mine' as is_own,
        private.side_in_chat(one.id, p_conversation_id) as side
      from (select distinct o.asker_id as id from open o) one
      join public.conversation_members cm
        on cm.workspace_id = private.current_workspace_id()
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = one.id
       and cm.revoked_at is null
      join public.participants asker
        on asker.workspace_id = cm.workspace_id
       and asker.id = cm.participant_id
       and asker.revoked_at is null
  ), here as materialized (
    select o.id, o.created_at, o.expires_at, o.asker_id, o.origin_message_id,
      place.cause_question_id is not distinct from o.id as is_cause, exists (
        select 1 from private.pending_answers held
         where held.workspace_id = private.current_workspace_id()
           and held.knowledge_request_id = o.id
           and held.status = 'waiting'
           and not held.came_as_reply
      ) as has_waiting_answer
      from open o
      join askers a on a.id = o.asker_id and a.side <> '{}'::uuid[]
     cross join place
     where case when place.is_below_a_question then o.origin_message_id = p_thread_root_message_id
       else (place.cause_question_id is null or place.cause_question_id = o.id or not exists (
         select 1 from open cause where cause.id = place.cause_question_id
       )) and not exists (
         select 1 from private.pending_answers reply
          where reply.workspace_id = private.current_workspace_id()
            and reply.knowledge_request_id = o.id
            and reply.status = 'waiting'
       ) and (place.is_direct
         or o.asker_id = any(p_mentioned_participant_ids)
         or place.cause_question_id = o.id
         or (not a.is_own and (a.side && p_mentioned_participant_ids or place.cause_sender_id = any(a.side))))
       end
  ), without_reply as materialized (
    select h.id, h.created_at, h.has_waiting_answer, h.is_cause
      from here h
     where h.has_waiting_answer or not exists (
         select 1
           from private.find_reply_to_question(
             p_conversation_id, h.origin_message_id, h.asker_id, p_agent_participant_id, h.expires_at)
       ) or exists (
         select 1 from public.knowledge_responses k
          where k.workspace_id = private.current_workspace_id()
            and k.knowledge_request_id = h.id
       )
  )
  select q.id, case when q.has_waiting_answer then 'waiting' else 'open' end
    from (select * from without_reply r order by r.is_cause desc, r.created_at desc offset 0) q
   where exists (select 1 from private.unpermitted_answer_audience(q.id))
   order by q.is_cause desc, q.created_at desc
   limit 1
$$;

create or replace function private.was_share_notice(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_idempotency_key text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_idempotency_key like 'share-notice:%' and exists (
    select 1 from public.invitations i
     where i.workspace_id = private.current_workspace_id()
       and i.conversation_id = p_conversation_id
       and i.created_by_participant_id = p_sender_participant_id
       and 'share-notice:' || i.id::text = p_idempotency_key
  )
$$;

create or replace function private.last_word_of_talk(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_before_sequence bigint,
  p_message_id uuid
)
returns table (message_id uuid, participant_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  select said.id, said.sender_participant_id
    from public.messages said
   where said.workspace_id = private.current_workspace_id()
     and said.conversation_id = p_conversation_id
     and (said.thread_root_message_id is null or said.broadcast_to_channel)
     and said.sequence < p_before_sequence
     and said.id <> p_message_id
     and said.deleted_at is null
     and case
       when said.sender_participant_id = p_agent_participant_id then
         said.kind = 'knowledge_response' or exists (
           select 1 from private.pending_answers pa
            where pa.workspace_id = said.workspace_id
              and pa.message_id = said.id
         )
       else
         (said.kind in ('message', 'knowledge_response')
           and not private.was_share_notice(said.conversation_id, said.sender_participant_id, said.idempotency_key))
         or exists (
           select 1 from public.participants speaker
            where speaker.workspace_id = said.workspace_id
              and speaker.id = said.sender_participant_id
              and speaker.kind in ('human', 'external_contact')
         )
     end
   order by said.sequence desc
   limit 1
$$;

create or replace function private.people_reached(
  p_message_id uuid,
  p_conversation_id uuid,
  p_agent_participant_id uuid,
  p_sequence bigint,
  p_thread_root_message_id uuid,
  p_causation_id uuid,
  p_mentioned_participant_ids uuid[]
)
returns table (participant_id uuid, message_id uuid, reason text)
language sql
volatile
security definer
set search_path = ''
as $$
  with mine as materialized (
    select private.side_of(p_agent_participant_id) as ids
  )
  select said.sender_participant_id, said.id, 'answers'::text
    from public.messages said
   where said.workspace_id = private.current_workspace_id()
     and said.conversation_id = p_conversation_id
     and said.id = p_causation_id
  union all
  select kr.requester_participant_id, kr.origin_message_id, 'answers'
    from mine
    join public.messages said
      on said.workspace_id = private.current_workspace_id()
     and said.conversation_id = p_conversation_id
     and said.id = p_causation_id
    join public.knowledge_requests kr
      on kr.workspace_id = said.workspace_id
     and kr.id = said.knowledge_request_id
     and kr.recipient_participant_id = any(mine.ids)
     and not kr.requester_participant_id = any(mine.ids)
  union all
  select said.sender_participant_id, said.id, 'thread'
    from public.messages said
   where said.workspace_id = private.current_workspace_id()
     and said.conversation_id = p_conversation_id
     and said.id = p_thread_root_message_id
  union all
  select before.sender_participant_id, before.id, 'thread'
    from (
      select said.id, said.sender_participant_id
        from mine
        join public.messages said
          on said.workspace_id = private.current_workspace_id()
         and said.conversation_id = p_conversation_id
         and said.thread_root_message_id = p_thread_root_message_id
         and said.sequence < p_sequence
         and said.id <> p_message_id
         and said.deleted_at is null
       where (not said.sender_participant_id = any(mine.ids) or said.kind = 'message')
         and not private.was_share_notice(said.conversation_id, said.sender_participant_id, said.idempotency_key)
       order by said.sequence desc
       limit 1
    ) before
  union all
  select named.id, null::uuid, 'mentions'
    from pg_catalog.unnest(p_mentioned_participant_ids) as named(id)
  union all
  select cm.participant_id, null::uuid, 'mentions'
    from public.conversations c
    join public.conversation_members cm
      on cm.workspace_id = c.workspace_id
     and cm.conversation_id = c.id
     and cm.participant_id <> p_agent_participant_id
   where c.workspace_id = private.current_workspace_id()
     and c.id = p_conversation_id
     and c.kind = 'dm'
$$;

create or replace function private.find_outsiders_of_message(
  p_message_id uuid,
  p_conversation_id uuid,
  p_agent_participant_id uuid,
  p_sequence bigint,
  p_thread_root_message_id uuid,
  p_causation_id uuid,
  p_is_broadcast boolean,
  p_mentioned_participant_ids uuid[],
  p_scope text
)
returns table (participant_id uuid, message_id uuid, reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_thread_id uuid := case when p_scope = 'edit' then coalesce(p_thread_root_message_id, p_message_id)
    else p_thread_root_message_id end;
  v_guests uuid[] := array(select private.guests_in_chat(p_conversation_id));
  v_mine uuid[] := private.side_of(p_agent_participant_id);
  v_reached uuid[];
  v_named uuid[];
begin
  if p_scope = 'edit' then
    return query
      select pa.reply_to_participant_id, pa.reply_to_message_id, 'approved'::text
        from private.pending_answers pa
       where pa.workspace_id = v_workspace_id
         and pa.message_id = p_message_id
         and pa.status in ('sent', 'changed');
  end if;

  if v_guests <> '{}'::uuid[] and p_scope <> 'mention' then
    return query
      select said.sender_participant_id, said.id, 'answers'::text
        from public.messages said
       where said.workspace_id = v_workspace_id
         and said.conversation_id = p_conversation_id
         and said.id = p_causation_id
         and said.sender_participant_id = any(v_guests);
    return query
      select said.sender_participant_id, said.id, 'thread'::text
        from public.messages said
       where said.workspace_id = v_workspace_id
         and said.conversation_id = p_conversation_id
         and said.thread_root_message_id = v_thread_id
         and (p_scope = 'edit' or said.sequence < p_sequence)
         and said.sender_participant_id = any(v_guests)
         and said.deleted_at is null
       order by said.sequence desc
       limit 1;
    return query
      select said.sender_participant_id, said.id, 'thread'::text
        from public.messages said
       where said.workspace_id = v_workspace_id
         and said.conversation_id = p_conversation_id
         and said.id = v_thread_id
         and said.sender_participant_id = any(v_guests);
  end if;

  return query
    select g.id, null::uuid, 'mentions'::text
      from pg_catalog.unnest(v_guests) as g(id)
     where g.id = any(p_mentioned_participant_ids)
     order by g.id;

  if v_guests <> '{}'::uuid[] and p_scope <> 'mention'
     and (p_thread_root_message_id is null or p_is_broadcast) then
    return query
      select last_word.participant_id, last_word.message_id, 'next'::text
        from (values (p_sequence), (case when p_scope = 'edit' then 9223372036854775807 end)) as place(before_sequence)
       cross join lateral private.last_word_of_talk(
         p_agent_participant_id, p_conversation_id, place.before_sequence, p_message_id) last_word
       where last_word.participant_id = any(v_guests);
  end if;

  if p_scope <> 'mention' then
    return query
      select kr.requester_participant_id, kr.origin_message_id, 'question'::text
        from public.messages place
        join public.knowledge_requests kr
          on kr.workspace_id = place.workspace_id
         and kr.id = place.knowledge_request_id
         and kr.recipient_participant_id = any(v_mine)
        join public.participants asked
          on asked.workspace_id = kr.workspace_id
         and asked.id = kr.recipient_participant_id
         and asked.kind in ('agent', 'service')
       where place.workspace_id = v_workspace_id
         and place.conversation_id = p_conversation_id
         and (place.id = p_thread_root_message_id or (place.id = p_causation_id
           and kr.requester_participant_id = any(v_guests || v_mine)))
         and private.side_in_chat(kr.requester_participant_id, p_conversation_id) <> '{}'::uuid[]
         and (not kr.requester_participant_id = any(v_mine)
           or (kr.status = 'open' and kr.expires_at > pg_catalog.clock_timestamp())
           or exists (
             select 1 from private.pending_answers held
              where held.workspace_id = kr.workspace_id
                and held.conversation_id = kr.conversation_id
                and held.agent_participant_id = any(v_mine)
                and private.is_text_about(held, kr.id, kr.origin_message_id)
           ));
  end if;

  select coalesce(pg_catalog.array_agg(distinct reached.participant_id), '{}'::uuid[]),
      coalesce(pg_catalog.array_agg(distinct reached.participant_id) filter (where reached.reason = 'mentions'), '{}'::uuid[])
    into v_reached, v_named
    from private.people_reached(
      p_message_id, p_conversation_id, p_agent_participant_id, p_sequence,
      case when p_scope <> 'mention' then p_thread_root_message_id end,
      case when p_scope <> 'mention' then p_causation_id end,
      p_mentioned_participant_ids) reached;
  if v_reached <> '{}'::uuid[] then
    return query
      select q.asker_participant_id, q.origin_message_id, q.reason
        from private.questions_that_hold(p_agent_participant_id, p_conversation_id, v_reached, v_named) q
       order by q.is_own_side, q.reason desc, q.origin_message_id;
  end if;
end;
$$;

create or replace function private.decide_pending_answer_in_tx(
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
  v_conv record;
  v_kreq public.knowledge_requests%rowtype;
  v_pending private.pending_answers%rowtype;
  v_status text;
  v_published record;
  v_is_member_reader boolean;
  v_guest_ids uuid[];
  v_blocker text;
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
     or p_decision is null
     or p_decision not in ('send', 'refuse')
     or p_seen_key is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) not between 1 and 256
     or (p_always is not null and (p_decision <> 'send' or p_always not in ('chat', 'workspace')))
     or (p_answer is not null and (p_decision <> 'send' or pg_catalog.char_length(v_answer) not between 1 and 12000)) then
    outcome := 'invalid_input';
    return next;
    return;
  end if;

  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'v', 1, 'id', p_pending_answer_id, 'decision', p_decision,
      'answer', v_answer, 'always', p_always, 'seenKey', p_seen_key
    )::text, 'UTF8')), 'hex');

  select pa.conversation_id, pa.knowledge_request_id, pa.agent_participant_id, kr.requester_participant_id
    into v_peek
    from private.pending_answers pa
    join public.knowledge_requests kr
      on kr.workspace_id = pa.workspace_id
     and kr.id = pa.knowledge_request_id
   where pa.workspace_id = v_workspace_id
     and pa.id = p_pending_answer_id;

  if not found then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and ct.participant_id = v_peek.requester_participant_id
   order by ct.id::text asc
   for share;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id in (v_caller_id, v_peek.agent_participant_id, v_peek.requester_participant_id)
   order by p.id::text asc
   for share;

  select * into v_caller from public.participants p where p.workspace_id = v_workspace_id and p.id = v_caller_id;
  select * into v_agent from public.participants p
   where p.workspace_id = v_workspace_id and p.id = v_peek.agent_participant_id;

  if v_caller.revoked_at is not null
     or private.may_act_as_participant(v_caller.id, v_caller.role, v_agent.kind, v_agent.owner_participant_id) is not true then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;

  select c.id into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
   for no key update;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id in (v_peek.agent_participant_id, v_peek.requester_participant_id)
   order by cm.participant_id::text asc
   for share;

  select * into v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = v_peek.knowledge_request_id
   for no key update;

  select * into v_pending
    from private.pending_answers pa
   where pa.workspace_id = v_workspace_id
     and pa.id = p_pending_answer_id
   for update;

  knowledge_request_id := v_kreq.id;
  status := v_pending.status;
  decided_at := v_pending.decided_at;

  if v_pending.decision_key = p_idempotency_key and v_pending.decided_by_participant_id = v_caller_id then
    if v_pending.decision_hash <> v_hash then
      outcome := 'idempotency_conflict';
      return next;
      return;
    end if;
    select r.message_id, m.sequence into message_id, sequence
      from public.knowledge_responses r
      join public.messages m
        on m.workspace_id = r.workspace_id
       and m.id = r.message_id
     where r.workspace_id = v_workspace_id
       and r.knowledge_request_id = v_kreq.id;
    outcome := 'ok';
    replayed := true;
    return next;
    return;
  end if;

  select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
      coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
    into v_is_member_reader, v_guest_ids
    from private.answer_audience(v_kreq.id) q;

  v_blocker := private.pending_answer_blocker(v_conv.id, v_agent.id, v_kreq.requester_participant_id);
  v_now := pg_catalog.clock_timestamp();
  outcome := case
    when v_pending.status in ('sent', 'changed', 'refused') then 'already_decided'
    when v_kreq.status <> 'open' or v_kreq.expires_at <= v_now then 'question_ended'
    when v_pending.status = 'ended' then 'stale_view'
    when v_blocker is not null then v_blocker
    when private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids)
      <> p_seen_key then 'stale_view'
    when p_always = 'workspace' and not (v_is_member_reader and v_guest_ids = '{}'::uuid[]) then 'invalid_input'
    else 'ok'
  end;
  if outcome <> 'ok'
     and not (p_decision = 'refuse' and outcome is not distinct from v_blocker) then
    return next;
    return;
  end if;

  if p_always is not null then
    insert into private.answer_permissions (
      workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id,
      granted_by_participant_id, granted_at
    )
    select v_workspace_id, v_agent.id, q.audience,
        case when p_always = 'chat' then v_conv.id end, q.guest_participant_id, v_caller_id, v_now
      from (
        select 'members'::text as audience, null::uuid as guest_participant_id where v_is_member_reader
        union all
        select 'guest'::text, g from pg_catalog.unnest(v_guest_ids) as g
      ) q
    on conflict do nothing;
  end if;

  v_status := case when p_decision = 'refuse' then 'refused' when v_answer is null then 'sent' else 'changed' end;
  update private.pending_answers pa
     set status = v_status,
         answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
         decided_by_participant_id = v_caller_id, decided_at = v_now,
         decision_key = p_idempotency_key, decision_hash = v_hash
   where pa.workspace_id = v_workspace_id
     and pa.id = v_pending.id;

  if v_status = 'sent' then
    select * into strict v_published from private.publish_knowledge_answer_in_tx(
      v_kreq.id, v_pending.outcome, v_pending.answer, v_pending.note, v_pending.sources,
      v_pending.uncertainties, v_pending.as_of_at, v_pending.idempotency_key, v_pending.payload_hash,
      v_caller_id, v_status);
  elsif v_status = 'changed' then
    select * into strict v_published from private.publish_knowledge_answer_in_tx(
      v_kreq.id, 'answered', v_answer, null, '[]'::jsonb,
      '{}'::text[], v_now, v_pending.idempotency_key, v_pending.payload_hash, v_caller_id, v_status);
  elsif outcome = 'ok' then
    begin
      select * into strict v_published from private.publish_knowledge_answer_in_tx(
        v_kreq.id, 'restricted', null, null, '[]'::jsonb,
        '{}'::text[], null, v_pending.idempotency_key, v_pending.payload_hash, v_caller_id, v_status);
    exception when sqlstate 'NB409' then
      outcome := 'refused_without_message';
    end;
  end if;

  if outcome = 'ok' then
    message_id := v_published.message_id;
    sequence := v_published.sequence;
    outbox_id := v_published.outbox_id;
  else
    update public.knowledge_requests kr
       set waiting_for_person_since = null, updated_at = v_now
     where kr.workspace_id = v_workspace_id
       and kr.id = v_kreq.id;
  end if;

  outcome := 'ok';
  status := v_status;
  decided_at := v_now;
  return next;
end;
$$;

create or replace function private.find_unpermitted_outsider(
  p_message_id uuid,
  p_conversation_id uuid,
  p_agent_participant_id uuid,
  p_sequence bigint,
  p_thread_root_message_id uuid,
  p_causation_id uuid,
  p_is_broadcast boolean,
  p_mentioned_participant_ids uuid[],
  p_scope text
)
returns table (participant_id uuid, message_id uuid, reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_outsider record;
  v_permitted uuid[] := '{}'::uuid[];
  v_thread_id uuid := case when p_scope = 'edit' then coalesce(p_thread_root_message_id, p_message_id)
    else p_thread_root_message_id end;
begin
  for v_outsider in
    select o.participant_id, o.message_id, o.reason
      from private.find_outsiders_of_message(
        p_message_id, p_conversation_id, p_agent_participant_id, p_sequence, p_thread_root_message_id,
        p_causation_id, p_is_broadcast, p_mentioned_participant_ids, p_scope) o
  loop
    continue when v_outsider.participant_id = any(v_permitted);
    if exists (
      select 1 from private.unpermitted_message_audience(
        p_agent_participant_id, p_conversation_id, v_thread_id, v_outsider.participant_id)
    ) or (v_outsider.reason = 'approved' and not exists (
      select 1 from private.message_audience(
        p_agent_participant_id, p_conversation_id, v_thread_id, v_outsider.participant_id)
    )) then
      return query select v_outsider.participant_id, v_outsider.message_id, v_outsider.reason;
      return;
    end if;
    v_permitted := v_permitted || v_outsider.participant_id;
  end loop;
end;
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
     or v_message.deleted_at is not null or not exists (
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
         or private.was_replaced(v_message.sender_participant_id, v_message.conversation_id, v_hash) then
        raise exception 'message_was_refused' using errcode = 'NB403';
      elsif exists (
        select 1 from private.find_waiting_words(v_message.sender_participant_id, v_message.conversation_id, v_hash)
      ) then
        raise exception 'message_waits_for_person:%:next::same_words', v_message.sender_participant_id using errcode = 'NB403';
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
  if private.text_of_message(v_message.blocks) <> ''
     and private.was_replaced(v_message.sender_participant_id, v_message.conversation_id, v_content_hash) then
    raise exception 'message_waits_for_person:%:next:%', v_message.sender_participant_id,
      case when v_scope = 'new' then ':same_words' end using errcode = 'NB403';
  end if;
  return new;
end;
$$;

create or replace function private.answer_or_replace_in_tx(
  p_knowledge_request_id uuid,
  p_outcome text,
  p_answer text,
  p_note text,
  p_sources jsonb,
  p_uncertainties text[],
  p_as_of_at timestamptz,
  p_idempotency_key text,
  p_is_reply boolean
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  response_id uuid,
  response_outcome text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  as_of_at timestamptz,
  created_at timestamptz,
  replayed boolean,
  current_status text,
  invalid_source_index integer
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
  v_conversation_id uuid;
  v_earlier private.pending_answers%rowtype;
  v_result record;
  v_answered public.knowledge_responses%rowtype;
  v_asker_id uuid;
  v_outcome text;
  v_now timestamptz;
  v_text_hash text := private.hash_words(p_answer);
  v_texts text[] := p_answer || private.other_words_of(p_answer, p_note, p_uncertainties);
begin
  select kr.conversation_id, kr.requester_participant_id into v_conversation_id, v_asker_id
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = p_knowledge_request_id;

  if not p_is_reply and (exists (
    select 1 from private.pending_answers other
     where other.workspace_id = v_workspace_id
       and other.conversation_id = v_conversation_id
       and other.agent_participant_id = v_agent_id
       and p_idempotency_key = any(other.more_keys || other.idempotency_key)
       and (other.came_as_reply or other.knowledge_request_id is null)
       and other.status <> 'ended'
  ) or exists (
    select 1 from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = v_conversation_id
       and m.sender_participant_id = v_agent_id
       and m.idempotency_key = p_idempotency_key
  )) then
    outcome := 'idempotency_conflict';
    knowledge_request_id := p_knowledge_request_id;
    inbox_count := 0;
    replayed := false;
    current_status := 'open';
    return next;
    return;
  end if;

  if exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = v_workspace_id
       and pa.knowledge_request_id = p_knowledge_request_id
       and pa.agent_participant_id = v_agent_id
       and pa.status = 'refused'
       and p_idempotency_key = any(pa.more_keys || pa.idempotency_key)
       and pa.answer_hash = v_text_hash
  ) and exists (
    select 1 from public.knowledge_requests kr
     where kr.workspace_id = v_workspace_id
       and kr.id = p_knowledge_request_id
       and kr.status = 'open'
  ) then
    v_outcome := 'answer_was_refused';
  end if;

  select * into v_earlier from private.find_replaced_reply(v_conversation_id, v_agent_id, p_idempotency_key);
  if not found and v_outcome is null then
    begin
      select * into strict v_result
        from private.answer_knowledge_request_in_tx(
          p_knowledge_request_id, p_outcome, p_answer, p_note, p_sources, p_uncertainties, p_as_of_at, p_idempotency_key);
      select * into v_earlier from private.find_replaced_reply(v_conversation_id, v_agent_id, p_idempotency_key);
      if found then
        raise exception 'the_reply_was_replaced' using errcode = 'NB407';
      end if;
      if v_result.outcome in ('ok', 'waits_for_person', 'answer_already_waits') and v_result.replayed is not true
         and private.has_refused_words(v_conversation_id, v_texts, p_knowledge_request_id) then
        v_outcome := 'answer_was_refused';
        raise exception 'the_text_was_refused' using errcode = 'NB407';
      end if;
      if v_result.outcome = 'ok' and v_result.replayed is not true and private.current_principal_kind() = 'machine' then
        select case when pg_catalog.bool_or(waiting.question_id = p_knowledge_request_id) then 'answer_already_waits'
            when pg_catalog.count(*) > 0 or private.has_refused_words(v_conversation_id, v_texts, null) or exists (
              select 1 from pg_catalog.unnest(v_texts) as one(words)
               where private.was_replaced(v_agent_id, v_conversation_id, private.hash_words(one.words))
            ) then 'waits_for_person' end
          into v_outcome
          from pg_catalog.unnest(v_texts) as said(words)
         cross join lateral private.find_waiting_words(
           v_agent_id, v_conversation_id, private.hash_words(said.words)) waiting
         where said.words is not null;
        if v_outcome is not null then
          select * into v_answered
            from public.knowledge_responses r
           where r.workspace_id = v_workspace_id
             and r.id = v_result.response_id;
          raise exception 'these_words_need_a_yes' using errcode = 'NB407';
        end if;
      end if;
    exception when sqlstate 'NB407' then
      null;
    end;
  end if;
  if v_outcome = 'waits_for_person' then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id in (v_agent_id, v_asker_id)
     order by p.id::text asc
       for share;
    if private.is_active_principal() is not true then
      v_outcome := 'forbidden_participant';
    end if;
  end if;
  if v_outcome = 'waits_for_person' then
    v_now := pg_catalog.clock_timestamp();
    perform 1
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = v_conversation_id
       for no key update;
    update public.knowledge_requests kr
       set waiting_for_person_since = v_now, updated_at = v_now
     where kr.workspace_id = v_workspace_id
       and kr.id = p_knowledge_request_id
       and kr.status = 'open'
       and kr.expires_at > v_now
       and not exists (
         select 1 from private.pending_answers structured
          where structured.workspace_id = kr.workspace_id
            and structured.knowledge_request_id = kr.id
            and structured.status = 'waiting'
            and not structured.came_as_reply
       );
    if found then
      update private.pending_answers pa
         set status = 'ended', answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
             decided_at = v_now
       where pa.workspace_id = v_workspace_id
         and pa.knowledge_request_id = p_knowledge_request_id
         and pa.status = 'waiting';
      insert into private.pending_answers (
        workspace_id, conversation_id, knowledge_request_id, agent_participant_id, outcome, answer, note, sources,
        uncertainties, as_of_at, idempotency_key, payload_hash, answer_hash, created_at, came_as_reply
      ) values (
        v_workspace_id, v_conversation_id, p_knowledge_request_id, v_agent_id, v_answered.outcome, v_answered.answer,
        v_answered.note, v_answered.sources, v_answered.uncertainties, v_answered.as_of_at, p_idempotency_key,
        v_answered.payload_hash, v_text_hash, v_now, p_is_reply
      );
      as_of_at := v_answered.as_of_at;
      created_at := v_now;
      response_outcome := v_answered.outcome;
    else
      select case when kr.status = 'open' and kr.expires_at > v_now then 'answer_already_waits' else 'invalid_transition' end,
          kr.status
        into v_outcome, current_status
        from public.knowledge_requests kr
       where kr.workspace_id = v_workspace_id
         and kr.id = p_knowledge_request_id;
    end if;
  end if;
  if v_outcome is not null then
    outcome := v_outcome;
    knowledge_request_id := p_knowledge_request_id;
    inbox_count := 0;
    replayed := false;
    current_status := coalesce(current_status, 'open');
    return next;
    return;
  end if;
  if p_is_reply and v_earlier.id is null then
    if v_result.outcome = 'answer_already_waits' then
      select * into v_earlier
        from private.pending_answers pa
       where pa.workspace_id = v_workspace_id
         and pa.knowledge_request_id = p_knowledge_request_id
         and pa.agent_participant_id = v_agent_id
         and pa.status = 'waiting'
         and pa.came_as_reply
         and pa.answer_hash = v_text_hash;
      if found and not p_idempotency_key = any(v_earlier.more_keys || v_earlier.idempotency_key) then
        update private.pending_answers pa
           set more_keys = (pa.more_keys || p_idempotency_key)[greatest(1, pg_catalog.cardinality(pa.more_keys) - 48):]
         where pa.workspace_id = v_workspace_id
           and pa.id = v_earlier.id;
      end if;
    end if;
  end if;
  if v_earlier.id is not null then
    outcome := case when p_is_reply and v_earlier.knowledge_request_id = p_knowledge_request_id
        and v_earlier.answer_hash = v_text_hash then 'waits_for_person'
      else 'idempotency_conflict' end;
    knowledge_request_id := p_knowledge_request_id;
    response_outcome := v_earlier.outcome;
    inbox_count := 0;
    as_of_at := v_earlier.as_of_at;
    created_at := v_earlier.created_at;
    replayed := outcome = 'waits_for_person';
    current_status := 'open';
    return next;
    return;
  end if;

  if v_result.outcome = 'answer_already_waits' then
    begin
      update private.pending_answers pa
         set status = 'ended', answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
             decided_at = pg_catalog.clock_timestamp()
       where pa.workspace_id = v_workspace_id
         and pa.knowledge_request_id = p_knowledge_request_id
         and pa.agent_participant_id = v_agent_id
         and pa.status = 'waiting'
         and pa.came_as_reply;
      if found then
        select * into strict v_result
          from private.answer_knowledge_request_in_tx(
            p_knowledge_request_id, p_outcome, p_answer, p_note, p_sources, p_uncertainties, p_as_of_at, p_idempotency_key);
        if v_result.outcome not in ('ok', 'waits_for_person') then
          raise exception 'the_waiting_reply_stays' using errcode = 'NB407';
        end if;
        if v_result.outcome = 'ok' and private.has_refused_words(v_conversation_id, v_texts, null) then
          v_result.outcome := 'answer_was_refused';
          raise exception 'the_text_was_refused' using errcode = 'NB407';
        end if;
      end if;
    exception when sqlstate 'NB407' then
      null;
    end;
  end if;

  if p_is_reply and v_result.outcome = 'waits_for_person' and not v_result.replayed then
    update private.pending_answers pa
       set came_as_reply = true
     where pa.workspace_id = v_workspace_id
       and pa.knowledge_request_id = p_knowledge_request_id
       and pa.status = 'waiting';
  end if;
  return query
    select v_result.outcome, v_result.knowledge_request_id, v_result.response_id, v_result.response_outcome,
        v_result.message_id, v_result.sequence, v_result.outbox_id, v_result.inbox_count, v_result.as_of_at,
        v_result.created_at, v_result.replayed, v_result.current_status, v_result.invalid_source_index;
end;
$$;

create or replace function private.did_replace_reply(p_place_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.current_principal_kind() = 'machine' and exists (
    select 1
      from public.knowledge_requests kr
      join private.pending_answers pa
        on pa.workspace_id = kr.workspace_id
       and pa.conversation_id = kr.conversation_id
       and pa.knowledge_request_id = kr.id
       and pa.agent_participant_id = private.current_participant_id()
       and pa.came_as_reply
       and pa.status = 'ended'
       and pa.decided_at >= pg_catalog.transaction_timestamp()
     where kr.workspace_id = private.current_workspace_id()
       and (kr.id = p_place_id or kr.origin_message_id = p_place_id)
  )
$$;

create or replace function private.end_waiting_reply(
  p_agent_participant_id uuid,
  p_thread_root_message_id uuid,
  p_message_id uuid
)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_question_id uuid;
begin
  if not exists (
    select 1 from public.messages m
     where m.workspace_id = private.current_workspace_id()
       and m.id = p_message_id
       and private.text_of_message(m.blocks) <> ''
  ) then
    return;
  end if;
  select kr.id into v_question_id
    from public.knowledge_requests kr
   where kr.workspace_id = private.current_workspace_id()
     and kr.origin_message_id = p_thread_root_message_id
     and kr.recipient_participant_id = p_agent_participant_id
     and kr.status = 'open'
     and kr.waiting_for_person_since is not null
   for no key update skip locked;
  if not found then
    return;
  end if;
  update private.pending_answers pa
     set status = 'ended', answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
         decided_at = pg_catalog.clock_timestamp(), replaced_by_message_id = p_message_id
   where pa.workspace_id = private.current_workspace_id()
     and pa.knowledge_request_id = v_question_id
     and pa.status = 'waiting'
     and pa.came_as_reply;
  if found then
    update public.knowledge_requests kr
       set waiting_for_person_since = null, updated_at = pg_catalog.clock_timestamp()
     where kr.workspace_id = private.current_workspace_id()
       and kr.id = v_question_id;
  end if;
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
      if not v_earlier.came_as_reply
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
        r.outcome = 'answered' and r.note is null and r.sources = '[]'::jsonb and r.uncertainties = '{}'::text[]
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
            else same.came_as_reply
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
      exit when p_thread_root_message_id is null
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
     or (v_text = '' and coalesce(pg_catalog.cardinality(p_artefact_version_ids), 0) = 0) then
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
     and (v_text <> '' or exists (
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
    reached_participant_ids, held_for_message_ids
  ) values (
    v_workspace_id, p_conversation_id, v_agent_id, 'answered', v_text, v_now,
    p_idempotency_key, p_payload_hash, v_answer_hash, v_now, v_now + interval '7 days',
    v_reply_to, v_why, nullif(pg_catalog.split_part(v_reason, ':', 4), '')::uuid,
    p_thread_root_message_id, p_broadcast_to_channel,
    p_causation_id, p_correlation_id, mention_participant_ids, coalesce(p_artefact_version_ids, '{}'::uuid[]),
    p_sender_harness, array(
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

create or replace function private.oversight_list_entities_in_tx(
  p_conversation_id uuid,
  p_limit integer default 50
)
returns table (
  outcome text,
  access_scope text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_requests jsonb := '[]'::jsonb;
  v_handoffs jsonb := '[]'::jsonb;
  v_approvals jsonb := '[]'::jsonb;
  v_knowledge jsonb := '[]'::jsonb;
  v_memories jsonb := '[]'::jsonb;
  v_artefacts jsonb := '[]'::jsonb;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_requests
      from (
        select
          r.id,
          r.created_at,
          pg_catalog.jsonb_build_object(
            'id', r.id,
            'conversationId', r.conversation_id,
            'requesterParticipantId', r.requester_participant_id,
            'assigneeParticipantId', r.assignee_participant_id,
            'claimable', r.claimable,
            'requiredCapabilities', pg_catalog.to_jsonb(r.required_capabilities),
            'lease', case
              when r.claimable and r.assignee_participant_id is not null then pg_catalog.jsonb_build_object(
                'token', r.claim_lease_token,
                'expiresAt', r.claim_lease_expires_at
              )
              else null
            end,
            'title', r.title,
            'status', r.status,
            'awaiting', r.awaiting,
            'requiresReview', r.requires_review,
            'expiresAt', r.expires_at,
            'overdue', r.status in ('requested', 'accepted', 'needs_input') and r.expires_at <= v_now,
            'createdAt', r.created_at,
            'updatedAt', r.updated_at,
            'terminalAt', r.terminal_at,
            'correlationId', r.correlation_id,
            'transitionCount', r.transition_count
          ) as item
        from public.requests r
        where r.workspace_id = v_workspace_id
          and r.conversation_id = p_conversation_id
        order by r.created_at desc, r.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_handoffs
      from (
        select
          h.id,
          h.created_at,
          pg_catalog.jsonb_build_object(
            'id', h.id,
            'workspaceId', h.workspace_id,
            'conversationId', h.conversation_id,
            'requestId', h.request_id,
            'senderParticipantId', h.sender_participant_id,
            'senderDisplayName', sp.display_name,
            'recipientParticipantId', h.recipient_participant_id,
            'recipientDisplayName', rp.display_name,
            'status', h.status,
            'title', h.title,
            'objective', h.objective,
            'summary', h.summary,
            'expectedResult', h.expected_result,
            'decisions', h.decisions,
            'constraints', h.constraints,
            'openQuestions', h.open_questions,
            'citations', h.citations,
            'resultSummary', h.result_summary,
            'originMessageId', h.origin_message_id,
            'latestMessageId', h.latest_message_id,
            'closedAt', h.closed_at,
            'createdAt', h.created_at,
            'updatedAt', h.updated_at
          ) as item
        from public.handoffs h
        left join public.participants sp
          on sp.workspace_id = h.workspace_id
         and sp.id = h.sender_participant_id
        left join public.participants rp
          on rp.workspace_id = h.workspace_id
         and rp.id = h.recipient_participant_id
        where h.workspace_id = v_workspace_id
          and h.conversation_id = p_conversation_id
        order by h.created_at desc, h.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_approvals
      from (
        select
          a.id,
          a.created_at,
          pg_catalog.jsonb_build_object(
            'approvalId', a.id,
            'status', a.status,
            'action', a.action,
            'parameters', a.parameters,
            'parametersSha256', a.parameters_sha256,
            'conversationId', a.conversation_id,
            'requesterParticipantId', a.requester_participant_id,
            'requiredApproverParticipantId', a.required_approver_participant_id,
            'artefactVersionId', a.artefact_version_id,
            'artefactSha256', a.artefact_sha256,
            'requestId', a.request_id,
            'handoffId', a.handoff_id,
            'reason', a.reason,
            'consequences', a.consequences,
            'expiresAt', a.expires_at,
            'createdAt', a.created_at,
            'decidedAt', a.decided_at,
            'consumedAt', a.consumed_at,
            'terminalAt', a.terminal_at
          ) as item
        from public.approvals a
        where a.workspace_id = v_workspace_id
          and a.conversation_id = p_conversation_id
          and (
            v_access_scope = 'agent_owner'
            or a.artefact_version_id is null
            or exists (
              select 1
                from public.artefact_versions av
                join public.artefacts ar
                  on ar.workspace_id = av.workspace_id
                 and ar.id = av.artefact_id
               where av.workspace_id = a.workspace_id
                 and av.id = a.artefact_version_id
                 and ar.conversation_id = a.conversation_id
                 and (
                   ar.restricted_to_participant_id is null
                   or ar.restricted_to_participant_id = v_viewer_id
                 )
            )
          )
        order by a.created_at desc, a.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_knowledge
      from (
        select
          kr.id,
          kr.created_at,
          pg_catalog.jsonb_build_object(
            'id', kr.id,
            'conversationId', kr.conversation_id,
            'requesterParticipantId', kr.requester_participant_id,
            'recipientParticipantId', kr.recipient_participant_id,
            'question', kr.question,
            'purpose', kr.purpose,
            'domains', pg_catalog.to_jsonb(kr.domains),
            'sourcesRequested', kr.sources_requested,
            'followUpAllowed', kr.follow_up_allowed,
            'persistencePreference', kr.persistence_preference,
            'status', case when reply.message_id is null then kr.status else 'responded' end,
            'expiryTrigger', case when reply.message_id is null then kr.expiry_trigger end,
            'originMessageId', kr.origin_message_id,
            'correlationId', kr.correlation_id,
            'expiresAt', kr.expires_at,
            'overdue', kr.status = 'open' and kr.expires_at <= v_now and reply.message_id is null,
            'createdAt', kr.created_at,
            'updatedAt', kr.updated_at,
            'terminalAt', coalesce(reply.posted_at, kr.terminal_at),
            'responseOutcome', case when reply.message_id is null then kresp.outcome else 'answered' end
          ) as item
        from public.knowledge_requests kr
        left join public.knowledge_responses kresp
          on kresp.workspace_id = kr.workspace_id
         and kresp.knowledge_request_id = kr.id
        left join lateral private.find_reply_to_question(
          kr.conversation_id,
          case when kr.status in ('open', 'expired') and kresp.id is null then kr.origin_message_id end,
          kr.requester_participant_id, kr.recipient_participant_id, kr.expires_at) reply on true
        where kr.workspace_id = v_workspace_id
          and kr.conversation_id = p_conversation_id
        order by kr.created_at desc, kr.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by updated_at desc, id asc), '[]'::jsonb)
      into v_memories
      from (
        select
          mr.id,
          mr.updated_at,
          pg_catalog.jsonb_build_object(
            'id', mr.id,
            'workspaceId', mr.workspace_id,
            'scope', mr.scope,
            'conversationId', mr.conversation_id,
            'ownerParticipantId', mr.owner_participant_id,
            'kind', mr.kind,
            'status', mr.status,
            'origin', mr.origin,
            'currentVersion', mr.current_version,
            'title', mr.title,
            'summary', mr.summary,
            'body', mr.body,
            'tags', pg_catalog.to_jsonb(mr.tags),
            'knowledgeDomains', pg_catalog.to_jsonb(mr.knowledge_domains),
            'replacesMemoryId', mr.replaces_memory_id,
            'supersededByMemoryId', mr.superseded_by_memory_id,
            'confirmedByParticipantId', mr.confirmed_by_participant_id,
            'confirmedAt', mr.confirmed_at,
            'createdAt', mr.created_at,
            'updatedAt', mr.updated_at,
            'terminalAt', mr.terminal_at
          ) as item
        from public.memory_records mr
        where mr.workspace_id = v_workspace_id
          and (
            (mr.scope = 'conversation' and mr.conversation_id = p_conversation_id)
            or mr.scope = 'workspace'
          )
        order by mr.updated_at desc, mr.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_artefacts
      from (
        select
          a.id,
          a.created_at,
          pg_catalog.jsonb_build_object(
            'id', a.id,
            'conversationId', a.conversation_id,
            'requestId', a.request_id,
            'sourceMessageId', a.source_message_id,
            'createdByParticipantId', a.created_by_participant_id,
            'title', a.title,
            'description', a.description,
            'latestVersionNumber', a.latest_version_number,
            'revokedAt', a.revoked_at,
            'revokedByParticipantId', a.revoked_by_participant_id,
            'revokeReason', a.revoke_reason,
            'isRestricted', a.restricted_to_participant_id is not null,
            'restricted', a.restricted_to_participant_id is not null,
            'restrictedToParticipantId', a.restricted_to_participant_id,
            'canDownload', (
              a.revoked_at is null
              and av.id is not null
              and av.revoked_at is null
              and av.scan_status = 'clean'
              and av.storage_deleted_at is null
              and (a.restricted_to_participant_id is null or a.restricted_to_participant_id = v_viewer_id)
            ),
            'createdAt', a.created_at,
            'updatedAt', a.updated_at,
            'latestVersion', case
              when av.id is null then null
              else pg_catalog.jsonb_build_object(
                'id', av.id,
                'artefactId', av.artefact_id,
                'versionNumber', av.version_number,
                'uploadedByParticipantId', av.uploaded_by_participant_id,
                'filename', av.filename,
                'declaredMimeType', av.declared_mime_type,
                'detectedMimeType', av.detected_mime_type,
                'sizeBytes', av.size_bytes::integer,
                'sha256', av.sha256,
                'scanStatus', av.scan_status,
                'scanVerdict', av.scan_verdict,
                'scanEngine', av.scan_engine,
                'scannedAt', av.scanned_at,
                'revokedAt', av.revoked_at,
                'revokedByParticipantId', av.revoked_by_participant_id,
                'revokeReason', av.revoke_reason,
                'createdAt', av.created_at,
                'updatedAt', av.updated_at
              )
            end
          ) as item
        from public.artefacts a
        left join public.artefact_versions av
          on av.workspace_id = a.workspace_id
         and av.artefact_id = a.id
         and av.version_number = a.latest_version_number
        where a.workspace_id = v_workspace_id
          and a.conversation_id = p_conversation_id
          and (
            v_access_scope = 'agent_owner'
            or a.restricted_to_participant_id is null
            or a.restricted_to_participant_id = v_viewer_id
          )
        order by a.created_at desc, a.id asc
        limit v_limit
      ) sub;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'requests', v_requests,
    'handoffs', v_handoffs,
    'approvals', v_approvals,
    'knowledgeRequests', v_knowledge,
    'memories', v_memories,
    'artefacts', v_artefacts
  );
end;
$$;

create or replace function private.text_of_kept_answer(p_knowledge_request_id uuid, p_answer_message_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select case
      when pg_catalog.char_length(whole.text) <= 16000 then whole.text
      else pg_catalog.left(r.answer, 16000 - pg_catalog.char_length(rest.text)) || rest.text
    end
    from public.knowledge_responses r
   cross join lateral (
     select nullif(pg_catalog.array_to_string(r.note || r.uncertainties, E'\n\n'), '') as text
   ) caveats
   cross join lateral (select pg_catalog.concat_ws(E'\n\n', r.answer, caveats.text) as text) whole
   cross join lateral (
     select pg_catalog.concat_ws(E'\n\n',
       U&'\2026', '[Nech cut the answer here. Its message ' || p_answer_message_id::text || ' has the rest.]', caveats.text) as text
   ) rest
   where r.workspace_id = private.current_workspace_id()
     and r.knowledge_request_id = p_knowledge_request_id
$$;

create or replace function private.keep_answer_in_tx(
  p_knowledge_request_id uuid,
  p_answer_message_id uuid,
  p_answer text,
  p_sources jsonb,
  p_as_of_at timestamptz
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_question record;
  v_source record;
begin
  select kr.question, kr.domains, kr.conversation_id, p.id as author_id, p.kind as author_kind into v_question
    from public.knowledge_requests kr
    join public.conversations c
      on c.workspace_id = kr.workspace_id
     and c.id = kr.conversation_id
     and c.kind in ('public_channel', 'private_channel')
    join public.participants p
      on p.workspace_id = kr.workspace_id
     and p.id = kr.recipient_participant_id
     and p.kind in ('human', 'agent', 'service')
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id
     and kr.persistence_preference <> 'none';
  if not found or coalesce(pg_catalog.jsonb_array_length(p_sources), 0) = 0 then
    return null;
  end if;

  select * into v_source from private.sources_that_count(p_sources, p_answer_message_id);
  if v_source.total = 0 then
    return null;
  end if;

  return private.save_kept_answer_in_tx(
    v_question.conversation_id, v_question.author_id, v_question.author_kind, p_knowledge_request_id,
    p_answer_message_id, v_question.question,
    coalesce(private.text_of_kept_answer(p_knowledge_request_id, p_answer_message_id), p_answer), v_question.domains, p_sources,
    v_source.message_ids, v_source.is_outside,
    p_as_of_at + interval '30 days');
end;
$$;

drop trigger if exists message_mentions_refuse_in_place_of_answer on public.message_mentions;
create trigger message_mentions_refuse_in_place_of_answer
  after insert on public.message_mentions
  referencing new table as added
  for each statement execute function private.refuse_message_in_place_of_answer();

grant create on schema private to nech_knowledge_writer, nech_governance_writer;
alter function private.share_notices_in_thread(uuid, uuid) owner to nech_knowledge_writer;
alter function private.find_replaced_reply(uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.end_waiting_reply(uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.side_of(uuid) owner to nech_knowledge_writer;
alter function private.early_reply_at(uuid) owner to nech_knowledge_writer;
alter function private.has_refused_words(uuid, text[], uuid) owner to nech_knowledge_writer;
alter function private.hash_words(text) owner to nech_knowledge_writer;
alter function private.hash_words_of_pending_answer() owner to nech_knowledge_writer;
alter function private.words_of_card(text, jsonb, uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.title_of_card(uuid, uuid) owner to nech_governance_writer;
alter function private.consequences_of_card(uuid) owner to nech_governance_writer;
alter function private.other_words_of(text, text, text[]) owner to nech_knowledge_writer;
alter function private.did_replace_reply(uuid) owner to nech_knowledge_writer;
alter function private.find_waiting_words(uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.is_text_about(private.pending_answers, uuid, uuid) owner to nech_knowledge_writer;
alter function private.questions_that_hold(uuid, uuid, uuid[], uuid[]) owner to nech_knowledge_writer;
alter function private.people_reached(uuid, uuid, uuid, bigint, uuid, uuid, uuid[]) owner to nech_knowledge_writer;
alter function private.find_open_question(uuid, uuid, uuid, uuid, uuid[]) owner to nech_knowledge_writer;
alter function private.was_share_notice(uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.last_word_of_talk(uuid, uuid, bigint, uuid) owner to nech_knowledge_writer;
alter function private.find_unpermitted_outsider(uuid, uuid, uuid, bigint, uuid, uuid, boolean, uuid[], text) owner to nech_knowledge_writer;
alter function private.does_wait(private.pending_answers) owner to nech_knowledge_writer;
alter function private.was_replaced(uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.has_open_no(uuid, uuid, text, uuid, text) owner to nech_knowledge_writer;
alter function private.did_words_go_out(private.pending_answers, text) owner to nech_knowledge_writer;
alter function private.other_hashes_of(text, text, text[]) owner to nech_knowledge_writer;
alter function private.text_of_kept_answer(uuid, uuid) owner to nech_knowledge_writer;
alter function private.side_in_chat(uuid, uuid) owner to nech_knowledge_writer;
alter function private.find_held_file(uuid, uuid, uuid[]) owner to nech_knowledge_writer;
alter function private.is_decision_of(private.pending_answers, uuid[]) owner to nech_knowledge_writer;
alter function private.hashes_of(text[]) owner to nech_knowledge_writer;
alter function private.was_refused(uuid, uuid, text, uuid) owner to nech_knowledge_writer;
alter function private.came_as_reply(uuid) owner to nech_knowledge_writer;
alter function private.answer_or_replace_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text, boolean) owner to nech_knowledge_writer;
revoke create on schema private from nech_knowledge_writer, nech_governance_writer;

revoke all on function
  private.share_notices_in_thread(uuid, uuid),
  private.find_replaced_reply(uuid, uuid, text),
  private.end_waiting_reply(uuid, uuid, uuid),
  private.side_of(uuid),
  private.early_reply_at(uuid),
  private.has_refused_words(uuid, text[], uuid),
  private.hash_words(text),
  private.hash_words_of_pending_answer(),
  private.words_of_card(text, jsonb, uuid, uuid, uuid),
  private.find_waiting_words(uuid, uuid, text),
  private.is_text_about(private.pending_answers, uuid, uuid),
  private.questions_that_hold(uuid, uuid, uuid[], uuid[]),
  private.people_reached(uuid, uuid, uuid, bigint, uuid, uuid, uuid[]),
  private.find_open_question(uuid, uuid, uuid, uuid, uuid[]),
  private.was_share_notice(uuid, uuid, text),
  private.last_word_of_talk(uuid, uuid, bigint, uuid),
  private.find_unpermitted_outsider(uuid, uuid, uuid, bigint, uuid, uuid, boolean, uuid[], text),
  private.does_wait(private.pending_answers),
  private.was_replaced(uuid, uuid, text),
  private.has_open_no(uuid, uuid, text, uuid, text),
  private.did_words_go_out(private.pending_answers, text),
  private.other_hashes_of(text, text, text[]),
  private.title_of_card(uuid, uuid),
  private.consequences_of_card(uuid),
  private.other_words_of(text, text, text[]),
  private.did_replace_reply(uuid),
  private.text_of_kept_answer(uuid, uuid),
  private.side_in_chat(uuid, uuid),
  private.find_held_file(uuid, uuid, uuid[]),
  private.is_decision_of(private.pending_answers, uuid[]),
  private.hashes_of(text[]),
  private.was_refused(uuid, uuid, text, uuid),
  private.came_as_reply(uuid),
  private.find_reply_to_question(uuid, uuid, uuid, uuid, timestamptz),
  private.answer_or_replace_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text, boolean)
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

grant execute on function private.find_reply_to_question(uuid, uuid, uuid, uuid, timestamptz)
  to nech_tenant, nech_oversight_reader, nech_knowledge_writer;
grant execute on function private.text_of_message(jsonb) to nech_tenant, nech_oversight_reader;
grant execute on function private.came_as_reply(uuid) to nech_tenant;
grant execute on function private.title_of_card(uuid, uuid) to nech_knowledge_writer;
grant execute on function private.consequences_of_card(uuid) to nech_knowledge_writer;
grant execute on function private.did_replace_reply(uuid) to nech_tenant;
grant execute on function private.share_notices_in_thread(uuid, uuid) to nech_tenant, nech_oversight_reader;
grant execute on function private.answer_or_replace_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text, boolean)
  to nech_tenant;

drop function if exists private.find_askers_without_answer(uuid, uuid, uuid[]);

reset lock_timeout;
