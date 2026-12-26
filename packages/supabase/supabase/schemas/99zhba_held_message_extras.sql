set lock_timeout = '5s';

create or replace function private.read_held_message_extras(p_pending_answer_ids uuid[])
returns table (
  pending_answer_id uuid,
  sender_harness text,
  mention_participant_ids uuid[],
  mention_count integer,
  mention_participant_ids_after_change uuid[],
  is_also_in_channel boolean
)
language sql
volatile
security definer
rows 50
set search_path = ''
as $$
  select pa.id, pa.sender_harness, told.all_ids, pg_catalog.cardinality(told.all_ids), told.named_ids,
      pa.broadcast_to_channel and pa.thread_root_message_id is not null
    from public.participants viewer
    join private.pending_answers pa
      on pa.workspace_id = viewer.workspace_id
     and pa.id = any(p_pending_answer_ids)
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
     and pa.expires_at > pg_catalog.clock_timestamp()
    join public.participants ai
      on ai.workspace_id = pa.workspace_id
     and ai.id = pa.agent_participant_id
     and ai.kind in ('agent', 'service')
     and ai.revoked_at is null
     and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
    cross join lateral (
      select private.find_inline_mentions(pa.conversation_id, pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('type', 'text', 'text', pa.answer))) as ids
    ) in_text
    cross join lateral (
      select coalesce(pg_catalog.array_agg(p.id order by p.display_name, p.id), '{}'::uuid[]) as all_ids,
          coalesce(pg_catalog.array_agg(p.id order by p.display_name, p.id)
            filter (where p.id = any(pa.mention_participant_ids)), '{}'::uuid[]) as named_ids
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
         and p.revoked_at is null
       where cm.workspace_id = pa.workspace_id
         and cm.conversation_id = pa.conversation_id
         and cm.revoked_at is null
         and p.id <> pa.agent_participant_id
         and p.id = any(pa.mention_participant_ids || in_text.ids)
         and (p.kind <> 'external_contact' or (
           private.can_guest_read_place(pa.conversation_id, p.id, pa.thread_root_message_id)
           and exists (
             select 1 from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.status = 'active'
                and (ct.hard_expires_at is null or ct.hard_expires_at > pg_catalog.clock_timestamp())
           )
         ))
    ) told
   where viewer.workspace_id = private.current_workspace_id()
     and viewer.id = private.current_participant_id()
     and private.current_principal_kind() = 'human'
     and private.current_auth_mode() = 'jwt'
     and private.is_active_principal()
$$;

grant create on schema private to nech_knowledge_writer;
alter function private.read_held_message_extras(uuid[]) owner to nech_knowledge_writer;
revoke create on schema private from nech_knowledge_writer;

revoke all on function private.read_held_message_extras(uuid[])
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;
grant execute on function private.read_held_message_extras(uuid[]) to nech_tenant;

reset lock_timeout;
