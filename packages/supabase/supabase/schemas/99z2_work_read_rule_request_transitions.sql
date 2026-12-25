set lock_timeout = '5s';

drop policy if exists request_transitions_select_member on public.request_transitions;
create policy request_transitions_select_member on public.request_transitions for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('requests:read') as can_read)
    and (conversation_id in (select private.member_conversation_ids_without_window('requests:read') as conversation_id)
         or (private.has_scope('requests:read') and private.is_request_visible_to_principal(workspace_id, conversation_id, request_id)))
  );

reset lock_timeout;
