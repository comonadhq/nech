set lock_timeout = '5s';

drop policy if exists conversations_select_member on public.conversations;
create policy conversations_select_member on public.conversations for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and id in (select private.member_conversation_ids() as conversation_id)
  );

reset lock_timeout;
