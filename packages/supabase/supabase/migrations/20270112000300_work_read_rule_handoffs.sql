set lock_timeout = '5s';

drop policy if exists handoffs_select_member on public.handoffs;
create policy handoffs_select_member on public.handoffs for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('handoffs:read') as can_read)
    and (conversation_id in (select private.member_conversation_ids_without_window('handoffs:read') as conversation_id)
         or (private.has_scope('handoffs:read') and private.is_handoff_visible_to_principal(workspace_id, conversation_id, id)))
  );

reset lock_timeout;
