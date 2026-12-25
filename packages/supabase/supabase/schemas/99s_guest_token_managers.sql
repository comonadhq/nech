set lock_timeout = '5s';

create or replace function private.can_replace_contact_credential(p_workspace_id uuid, p_contact_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.contacts ct
     where ct.workspace_id = p_workspace_id
       and ct.id = p_contact_id
       and private.current_principal_kind() = 'human'
       and private.can_manage_channel(ct.workspace_id, ct.conversation_id)
       and not exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = ct.workspace_id
            and cm.participant_id = ct.participant_id
            and cm.revoked_at is null
            and not private.can_manage_channel(cm.workspace_id, cm.conversation_id)
       )
  );
$$;

create or replace function private.rotate_contact_credential_in_tx(p_contact_id uuid, p_token_hash text, p_token_hint text)
returns table (outcome text, credential_expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  ct public.contacts%rowtype;
  v_now timestamptz;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  perform 1 from private.credentials c where c.workspace_id = w and c.contact_id = p_contact_id
    and c.revoked_at is null order by c.id for update;
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor, ct.participant_id) order by p.id for share;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = ct.conversation_id for share;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.participant_id = actor
    and (cm.conversation_id = ct.conversation_id or exists (
      select 1 from public.conversation_members g where g.workspace_id = w
        and g.conversation_id = cm.conversation_id and g.participant_id = ct.participant_id
        and g.revoked_at is null))
    order by cm.conversation_id for share;
  if not private.can_replace_contact_credential(w, ct.id) then outcome := 'forbidden'; return next; return; end if;
  if ct.status = 'revoked' then outcome := 'contact_revoked'; return next; return; end if;
  v_now := clock_timestamp();
  if ct.hard_expires_at is not null and ct.hard_expires_at <= v_now then
    outcome := 'hard_expired'; return next; return;
  end if;
  update private.credentials set revoked_at = v_now, revoked_by_participant_id = actor, revoke_reason = 'rotated'
    where workspace_id = w and contact_id = ct.id and revoked_at is null;
  select case
    when ct.hard_expires_at is not null then
      case
        when i.credential_ttl_seconds is not null then
          least(v_now + make_interval(secs => i.credential_ttl_seconds), ct.hard_expires_at)
        else ct.hard_expires_at
      end
    when i.credential_ttl_seconds is not null then
      v_now + make_interval(secs => i.credential_ttl_seconds)
    else null
  end into credential_expires_at
    from public.invitations i where i.workspace_id = w and i.id = ct.invitation_id;
  insert into private.credentials (workspace_id, participant_id, contact_id, principal_kind, scopes,
    token_hash, token_prefix, token_hint, expires_at, created_by_participant_id)
    values (w, ct.participant_id, ct.id, 'external-contact', ct.scopes, p_token_hash, 'nech_ext_', p_token_hint, credential_expires_at, actor);
  outcome := 'rotated';
  perform private.record_connect_audit(w, actor, 'contact.' || outcome, 'contact', ct.id, '{}');
  return next;
end $$;

grant create on schema private to nech_connect_writer;
alter function private.can_replace_contact_credential(uuid, uuid) owner to nech_connect_writer;
revoke create on schema private from nech_connect_writer;

revoke all on function private.can_replace_contact_credential(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_replace_contact_credential(uuid, uuid) to nech_tenant;

reset lock_timeout;
