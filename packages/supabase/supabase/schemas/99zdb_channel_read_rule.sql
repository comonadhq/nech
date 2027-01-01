set lock_timeout = '5s';

drop policy if exists channels_select_member on public.channels;
create policy channels_select_member on public.channels for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
  );

reset lock_timeout;
