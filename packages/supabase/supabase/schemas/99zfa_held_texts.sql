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
  v_askers uuid[];
begin
  if p_scope = 'edit' then
    return query
      select pa.reply_to_participant_id, pa.reply_to_message_id, pa.reply_reason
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
      select last_word.sender_participant_id, last_word.id, 'next'::text
        from (values (p_sequence), (case when p_scope = 'edit' then 9223372036854775807 end)) as place(before_sequence)
       cross join lateral (
         select said.id, said.sender_participant_id
           from public.messages said
          where said.workspace_id = v_workspace_id
            and said.conversation_id = p_conversation_id
            and said.sequence < place.before_sequence
            and said.id <> p_message_id
            and (said.thread_root_message_id is null or said.broadcast_to_channel)
            and said.deleted_at is null
            and case
              when said.sender_participant_id = p_agent_participant_id then
                said.kind = 'knowledge_response' or exists (
                  select 1 from private.pending_answers pa
                   where pa.workspace_id = v_workspace_id
                     and pa.message_id = said.id
                )
              else
                said.kind in ('message', 'knowledge_response') or exists (
                  select 1 from public.participants speaker
                   where speaker.workspace_id = v_workspace_id
                     and speaker.id = said.sender_participant_id
                     and speaker.kind in ('human', 'external_contact')
                )
            end
          order by said.sequence desc
          limit 1
       ) last_word
       where last_word.sender_participant_id = any(v_guests);
  end if;

  if p_scope <> 'mention' then
    return query
      select kr.requester_participant_id, kr.origin_message_id, 'question'::text
        from public.messages place
        join public.knowledge_requests kr
          on kr.workspace_id = place.workspace_id
         and kr.id = place.knowledge_request_id
         and kr.recipient_participant_id = p_agent_participant_id
         and least(kr.terminal_at, kr.expires_at) <= pg_catalog.clock_timestamp()
        join public.conversation_members cm
          on cm.workspace_id = kr.workspace_id
         and cm.conversation_id = kr.conversation_id
         and cm.participant_id = kr.requester_participant_id
         and cm.revoked_at is null
       where place.workspace_id = v_workspace_id
         and place.conversation_id = p_conversation_id
         and place.id in (p_thread_root_message_id, p_causation_id)
         and (
           private.participant_side(p_agent_participant_id, kr.requester_participant_id) <> 'mine'
           or exists (
             select 1 from private.pending_answers held
              where held.workspace_id = v_workspace_id
                and held.knowledge_request_id = kr.id
           )
         );
  end if;

  v_askers := p_mentioned_participant_ids || case when p_scope = 'mention' then '{}'::uuid[] else array(
    select cm.participant_id
      from public.conversations c
      join public.conversation_members cm
        on cm.workspace_id = c.workspace_id
       and cm.conversation_id = c.id
       and cm.participant_id <> p_agent_participant_id
     where c.workspace_id = v_workspace_id
       and c.id = p_conversation_id
       and c.kind = 'dm'
  ) end;
  if v_askers <> '{}'::uuid[] then
    return query
      select a.participant_id, a.message_id, 'no_answer'::text
        from private.find_askers_without_answer(p_agent_participant_id, p_conversation_id, v_askers) a;
  end if;
end;
$$;

reset lock_timeout;
