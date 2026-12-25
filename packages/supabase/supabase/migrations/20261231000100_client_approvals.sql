set lock_timeout = '5s';

create index if not exists oauth_authorization_codes_workspace_approver_idx
  on private.oauth_authorization_codes (workspace_id, approved_by_participant_id, created_at desc);

create or replace function private.list_own_client_approvals_in_tx()
returns table (
  connection_id uuid,
  participant_id uuid,
  participant_display_name text,
  provider text,
  client_name text,
  client_id_uri text,
  redirect_uri text,
  scopes text[],
  approved_at timestamptz,
  signed_in_at timestamptz,
  code_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return;
  end if;

  return query
  with own_codes as (
    select
      code.connection_id,
      target.id as participant_id,
      target.display_name,
      conn.provider,
      client.client_name,
      client.client_id_uri,
      code.redirect_uri,
      pg_catalog.regexp_replace(
        code.redirect_uri,
        '^(http://(?:127\.0\.0\.1|\[::1\]|localhost)):[0-9]*(?=[/?]|$)',
        '\1'
      ) as redirect_destination,
      code.scopes,
      code.created_at,
      case when code.exchanged_family_id is not null then code.consumed_at end as signed_in_at,
      code.expires_at,
      code.code_hash
    from private.oauth_authorization_codes code
    join private.oauth_clients client
      on client.id = code.client_id
     and client.revoked_at is null
    join public.connections conn
      on conn.workspace_id = code.workspace_id
     and conn.id = code.connection_id
     and conn.status = 'active'
     and conn.revoked_at is null
     and conn.transport = 'mcp'
     and conn.contact_id is null
    join public.participants target
      on target.workspace_id = conn.workspace_id
     and target.id = conn.participant_id
     and target.kind in ('agent', 'service')
     and target.revoked_at is null
     and target.owner_participant_id = v_caller_id
    where code.workspace_id = v_workspace_id
      and code.approved_by_participant_id = v_caller_id
  ),
  newest as (
    select distinct on (
      oc.connection_id,
      oc.client_name,
      oc.client_id_uri,
      oc.redirect_destination
    ) oc.*
    from own_codes oc
    order by
      oc.connection_id,
      oc.client_name,
      oc.client_id_uri,
      oc.redirect_destination,
      oc.created_at desc,
      oc.code_hash
  )
  select
    n.connection_id,
    n.participant_id,
    n.display_name,
    n.provider,
    n.client_name,
    n.client_id_uri,
    n.redirect_uri,
    n.scopes,
    n.created_at,
    n.signed_in_at,
    n.expires_at
  from newest n
  order by n.created_at desc, n.code_hash
  limit 200;
end;
$$;

grant create on schema private to nech_oauth_writer;

alter function private.list_own_client_approvals_in_tx() owner to nech_oauth_writer;

revoke create on schema private from nech_oauth_writer;

revoke all on function private.list_own_client_approvals_in_tx() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_connection_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.list_own_client_approvals_in_tx() to nech_tenant;

reset lock_timeout;
