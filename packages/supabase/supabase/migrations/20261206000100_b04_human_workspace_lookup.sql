create index if not exists participants_human_user_active_idx
  on public.participants (user_id, workspace_id)
  where kind = 'human' and revoked_at is null;

drop policy if exists workspaces_select_auth_helper on public.workspaces;
create policy workspaces_select_auth_helper on public.workspaces
  for select to nech_auth_helper
  using (true);

grant select (id, slug, name) on table public.workspaces to nech_auth_helper;

create or replace function private.list_human_workspaces(p_user_id uuid)
returns table (
  workspace_id uuid,
  workspace_slug text,
  workspace_name text,
  participant_id uuid,
  role text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    w.id as workspace_id,
    w.slug as workspace_slug,
    w.name as workspace_name,
    p.id as participant_id,
    p.role as role
  from public.participants p
  join public.workspaces w
    on w.id = p.workspace_id
  where p_user_id is not null
    and p.user_id = p_user_id
    and p.kind = 'human'
    and p.revoked_at is null
  order by w.slug asc, w.id asc
$$;

grant create on schema private to nech_auth_helper;

alter function private.list_human_workspaces(uuid) owner to nech_auth_helper;

revoke create on schema private from nech_auth_helper;

revoke all on function private.list_human_workspaces(uuid) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer;

grant execute on function private.list_human_workspaces(uuid) to nech_runtime;
