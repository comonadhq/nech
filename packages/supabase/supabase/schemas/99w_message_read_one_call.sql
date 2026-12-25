set lock_timeout = '5s';

create or replace function private.member_conversation_ids_without_window(p_required_scope text)
returns setof uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select member.conversation_id
    from private.member_conversation_ids() as member(conversation_id)
   where (select private.has_scope(p_required_scope))
     and (select private.current_principal_kind()) is distinct from 'external-contact'
$$;

grant create on schema private to nech_auth_helper;
alter function private.member_conversation_ids_without_window(text) owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;

revoke all on function private.member_conversation_ids_without_window(text) from public, anon, authenticated, service_role;
grant execute on function private.member_conversation_ids_without_window(text) to nech_tenant;

drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('messages:read') as can_read)
    and ((approval_id is null
          and conversation_id in (select private.member_conversation_ids_without_window('messages:read') as conversation_id))
         or (private.has_scope('messages:read')
             and (approval_id is null or private.is_approval_visible_to_principal(workspace_id, approval_id))
             and case when private.current_principal_kind() = 'external-contact'
                      then private.is_message_in_member_window(workspace_id, conversation_id, private.current_participant_id(), id)
                      else private.is_conversation_member(workspace_id, conversation_id) end))
  );

reset lock_timeout;
