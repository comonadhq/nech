set lock_timeout = '5s';

drop policy if exists memory_records_select_reader on public.memory_records;
create policy memory_records_select_reader on public.memory_records for select to nech_tenant
  using (
    workspace_id = (select private.current_workspace_id() as workspace_id
      where private.current_principal_kind() = any (array['human', 'machine']) and private.has_scope('memory:read'))
    and (scope = 'workspace'
      or (scope = 'personal' and owner_participant_id = (select private.current_participant_id() as participant_id
        where private.current_principal_kind() = any (array['human', 'machine']) and private.has_scope('memory:read')))
      or (scope = 'conversation'
        and conversation_id in (select private.member_conversation_ids_without_window('memory:read') as conversation_id)))
  );

reset lock_timeout;
