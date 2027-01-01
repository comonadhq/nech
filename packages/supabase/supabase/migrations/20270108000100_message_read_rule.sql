set lock_timeout = '5s';

create or replace function private.member_conversation_ids()
returns setof uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select cm.conversation_id
    from public.conversation_members cm
   where (select private.is_active_principal())
     and cm.workspace_id = (select private.current_workspace_id())
     and cm.participant_id = (select private.current_participant_id())
     and cm.revoked_at is null
$$;

grant create on schema private to nech_auth_helper;
alter function private.member_conversation_ids() owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;

revoke all on function private.member_conversation_ids() from public, anon, authenticated, service_role;
grant execute on function private.member_conversation_ids() to nech_tenant;

drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('messages:read') as can_read)
    and (approval_id is null or private.is_approval_visible_to_principal(workspace_id, approval_id))
    and ((select private.current_principal_kind() as principal_kind) is distinct from 'external-contact'
         or private.is_message_in_member_window(workspace_id, conversation_id, (select private.current_participant_id() as participant_id), id))
  );

reset lock_timeout;
