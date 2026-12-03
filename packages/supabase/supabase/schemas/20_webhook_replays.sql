create table if not exists private.webhook_replays (
  workspace_id uuid not null,
  connection_id uuid not null,
  provider text not null,
  event_id text not null,
  conversation_id uuid not null,
  received_at timestamptz not null default now(),
  constraint webhook_replays_pkey primary key (workspace_id, connection_id, provider, event_id),
  constraint webhook_replays_workspace_connection_fkey foreign key (workspace_id, connection_id) references public.connections (workspace_id, id) on delete cascade,
  constraint webhook_replays_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint webhook_replays_provider_check check (provider in ('chatgpt', 'grok')),
  constraint webhook_replays_event_id_check check (char_length(event_id) between 1 and 240)
);

create or replace function private.claim_webhook_event(
  p_workspace_id uuid,
  p_connection_id uuid,
  p_provider text,
  p_event_id text,
  p_conversation_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  if p_workspace_id is null
     or p_connection_id is null
     or p_provider is null
     or p_event_id is null
     or p_conversation_id is null
     or private.current_principal_kind() is distinct from 'machine'
     or private.current_workspace_id() is null
     or private.current_connection_id() is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or p_connection_id is distinct from private.current_connection_id()
     or p_provider not in ('chatgpt', 'grok')
     or pg_catalog.char_length(p_event_id) < 1
     or pg_catalog.char_length(p_event_id) > 240
     or not private.is_conversation_member(p_workspace_id, p_conversation_id)
     or not private.has_scope('messages:send') then
    return 'forbidden';
  end if;

  insert into private.webhook_replays (
    workspace_id,
    connection_id,
    provider,
    event_id,
    conversation_id
  ) values (
    p_workspace_id,
    p_connection_id,
    p_provider,
    p_event_id,
    p_conversation_id
  )
  on conflict on constraint webhook_replays_pkey do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    return 'claimed';
  end if;
  return 'duplicate';
end;
$$;

grant create on schema private to nech_auth_helper;

alter function private.claim_webhook_event(uuid, uuid, text, text, uuid) owner to nech_auth_helper;

revoke create on schema private from nech_auth_helper;

revoke all on function private.claim_webhook_event(uuid, uuid, text, text, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;

grant execute on function private.claim_webhook_event(uuid, uuid, text, text, uuid) to nech_tenant;

alter table private.webhook_replays enable row level security;
alter table private.webhook_replays force row level security;

drop policy if exists webhook_replays_select_auth_helper on private.webhook_replays;
create policy webhook_replays_select_auth_helper on private.webhook_replays
  for select to nech_auth_helper
  using (true);

drop policy if exists webhook_replays_insert_auth_helper on private.webhook_replays;
create policy webhook_replays_insert_auth_helper on private.webhook_replays
  for insert to nech_auth_helper
  with check (true);

revoke all on table private.webhook_replays from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;

grant select, insert on table private.webhook_replays to nech_auth_helper;
