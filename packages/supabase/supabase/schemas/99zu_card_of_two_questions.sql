set lock_timeout = '5s';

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
      join public.conversation_members cm
        on cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = g.id
     where g.id = any(p_mentioned_participant_ids)
     order by (
         select min(said.sequence)
           from public.knowledge_requests asked
           join public.messages said
             on said.workspace_id = asked.workspace_id
            and said.id = asked.origin_message_id
          where asked.workspace_id = v_workspace_id
            and asked.conversation_id = p_conversation_id
            and asked.requester_participant_id = g.id
            and asked.recipient_participant_id = any(v_mine)
            and asked.status = 'open'
            and asked.expires_at > pg_catalog.clock_timestamp()
       ), cm.created_at, g.id;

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
           ))
       order by place.sequence;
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
        left join public.messages said
          on said.workspace_id = v_workspace_id
         and said.id = q.origin_message_id
       order by q.is_own_side, q.reason desc, said.sequence, q.asker_participant_id;
  end if;
end;
$$;

create or replace function private.end_messages_below_removed_data()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = new.redacted_at
   where pa.workspace_id = new.workspace_id
     and pa.conversation_id = new.conversation_id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
     and (new.id in (pa.thread_root_message_id, pa.causation_id, pa.reply_to_message_id)
       or (new.id = any(pa.held_for_message_ids) and not exists (
         select 1 from public.participants asker
          where asker.workspace_id = new.workspace_id
            and asker.id = new.sender_participant_id
            and asker.kind = 'external_contact'
       )));
  return null;
end;
$$;

reset lock_timeout;
