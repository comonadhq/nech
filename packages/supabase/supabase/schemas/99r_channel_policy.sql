set lock_timeout = '5s';

create or replace function private.set_policy_in_tx(
  p_scope text, p_conv uuid, p_participant uuid, p_request uuid, p_expected_version integer, p_rules jsonb)
returns table (outcome text, policy_id uuid, version integer)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  prior public.policies%rowtype;
  target uuid := p_conv;
  quiet jsonb := coalesce(p_rules->'quietWindow',p_rules->'quietWindows'->0);
  r public.policies%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human' or not private.lock_governance_principal(null) then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_scope is null or p_scope not in ('workspace','channel','participant','request')
    or (p_scope = 'channel') <> (p_conv is not null) or (p_scope = 'participant') <> (p_participant is not null)
    or (p_scope = 'request') <> (p_request is not null) or p_expected_version is null or p_expected_version < 0
    or jsonb_typeof(p_rules) is distinct from 'object'
    or p_rules - array['wakeMode','maxHopDepth','maxWorkflowMessages','burstPerMinute','wakeRatePerMinute',
      'paused','quietWindow','quietWindows','blockedActions','approvalRequiredActions','maxApprovalTtlSeconds'] <> '{}'
    or jsonb_array_length(p_rules->'quietWindows') > 1 then
    outcome := 'invalid_input'; return next; return;
  end if;
  perform pg_advisory_xact_lock(9194,hashtext(w::text));
  select * into prior from public.policies p where p.workspace_id = w and p.scope = p_scope
    and p.conversation_id is not distinct from p_conv and p.participant_id is not distinct from p_participant
    and p.request_id is not distinct from p_request for no key update;
  if p_request is not null then
    select q.conversation_id into target from public.requests q where q.workspace_id = w and q.id = p_request for share;
    if not found then outcome := 'not_found'; return next; return; end if;
  end if;
  if not (case when exists (select 1 from public.channels c where c.workspace_id = w and c.conversation_id = target)
      then private.can_manage_channel(w,target) else private.is_workspace_admin() end) then
    outcome := 'forbidden'; return next; return;
  end if;
  if coalesce(prior.version,0) <> p_expected_version then outcome := 'conflict'; return next; return; end if;

  r.wake_mode := p_rules->>'wakeMode';
  r.max_hop_depth := (p_rules->>'maxHopDepth')::smallint;
  r.max_workflow_messages := (p_rules->>'maxWorkflowMessages')::smallint;
  r.burst_per_minute := (p_rules->>'burstPerMinute')::smallint;
  r.wake_rate_per_minute := (p_rules->>'wakeRatePerMinute')::smallint;
  r.quiet_start_minute := (quiet->>'startMinute')::smallint;
  r.quiet_end_minute := (quiet->>'endMinute')::smallint;
  r.paused := coalesce((p_rules->>'paused')::boolean,false);
  r.blocked_actions := array(select jsonb_array_elements_text(p_rules->'blockedActions'));
  r.approval_required_actions := array(select jsonb_array_elements_text(p_rules->'approvalRequiredActions'));
  r.max_approval_ttl_seconds := (p_rules->>'maxApprovalTtlSeconds')::integer;
  if prior.id is null then
    insert into public.policies as p(workspace_id,scope,conversation_id,participant_id,request_id,updated_by_participant_id,
      wake_mode,max_hop_depth,max_workflow_messages,burst_per_minute,wake_rate_per_minute,quiet_start_minute,
      quiet_end_minute,paused,blocked_actions,approval_required_actions,max_approval_ttl_seconds)
    values(w,p_scope,p_conv,p_participant,p_request,actor,r.wake_mode,r.max_hop_depth,r.max_workflow_messages,
      r.burst_per_minute,r.wake_rate_per_minute,r.quiet_start_minute,r.quiet_end_minute,r.paused,r.blocked_actions,
      r.approval_required_actions,r.max_approval_ttl_seconds) returning p.id,p.version into policy_id,version;
  else
    update public.policies p set version = prior.version + 1, updated_by_participant_id = actor, updated_at = clock_timestamp(),
      wake_mode = r.wake_mode, max_hop_depth = r.max_hop_depth, max_workflow_messages = r.max_workflow_messages,
      burst_per_minute = r.burst_per_minute, wake_rate_per_minute = r.wake_rate_per_minute, quiet_start_minute = r.quiet_start_minute,
      quiet_end_minute = r.quiet_end_minute, paused = r.paused, blocked_actions = r.blocked_actions,
      approval_required_actions = r.approval_required_actions, max_approval_ttl_seconds = r.max_approval_ttl_seconds
      where p.id = prior.id returning p.id,p.version into policy_id,version;
  end if;
  outcome := 'ok'; return next;
exception
  when foreign_key_violation then outcome := 'not_found'; return next;
  when check_violation or invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then
    outcome := 'invalid_input'; return next;
end $$;

reset lock_timeout;
