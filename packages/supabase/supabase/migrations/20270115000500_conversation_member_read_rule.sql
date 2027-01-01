set lock_timeout = '5s';

drop policy if exists conversation_members_select_self_or_manager on public.conversation_members;
drop policy if exists conversation_members_select_member on public.conversation_members;
create policy conversation_members_select_member on public.conversation_members for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and (conversation_id in (select private.member_conversation_ids() as conversation_id)
         or (private.is_active_principal()
             and (participant_id = private.current_participant_id()
                  or private.can_manage_channel(workspace_id, conversation_id))))
  );

create index if not exists conversation_members_live_participant_idx
  on public.conversation_members (workspace_id, participant_id) include (conversation_id)
  where revoked_at is null;

reset lock_timeout;
