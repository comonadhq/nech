set lock_timeout = '5s';

drop policy if exists knowledge_requests_select_member on public.knowledge_requests;
create policy knowledge_requests_select_member on public.knowledge_requests for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('knowledge:read') as can_read)
    and (conversation_id in (select private.member_conversation_ids_without_window('knowledge:read') as conversation_id)
         or (private.has_scope('knowledge:read')
           and private.is_knowledge_request_visible_to_principal(workspace_id, conversation_id, id)))
  );

reset lock_timeout;
