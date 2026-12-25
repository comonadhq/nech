set lock_timeout = '5s';

create or replace function private.record_participant_profile_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw_actor text;
  v_actor_id uuid;
  v_via_owner boolean;
begin
  v_raw_actor := nullif(pg_catalog.current_setting('nech.participant_id', true), '');
  if v_raw_actor is null then
    return new;
  end if;

  begin
    v_actor_id := v_raw_actor::uuid;
  exception
    when invalid_text_representation then
      return new;
  end;

  if new.profile_revision is distinct from old.profile_revision then
    v_via_owner := (new.display_name, new.description, new.knowledge_domains)
        is distinct from (old.display_name, old.description, old.knowledge_domains)
      and (new.handle, new.capabilities, new.owner_participant_id)
        is not distinct from (old.handle, old.capabilities, old.owner_participant_id)
      and new.kind = 'agent' and new.owner_participant_id is not distinct from v_actor_id;
    insert into public.audit_events (
      workspace_id,
      actor_kind,
      actor_participant_id,
      event_type,
      entity_type,
      entity_id,
      metadata
    ) values (
      new.workspace_id,
      'participant',
      v_actor_id,
      'participant.profile_updated',
      'participant',
      new.id,
      pg_catalog.jsonb_build_object(
        'profile_revision', new.profile_revision,
        'handle_changed', new.handle is distinct from old.handle,
        'via_admin', v_actor_id is distinct from new.id and not v_via_owner,
        'via_owner', v_via_owner,
        'display_name_changed', new.display_name is distinct from old.display_name
      )
    );
  end if;

  return new;
end;
$$;

create or replace function private.describe_agent_in_tx(
  p_participant_id uuid, p_description text, p_knowledge_domains text[], p_expected_revision integer
)
returns table (
  outcome text, participant_id uuid, handle text, display_name text, kind text, role text,
  owner_participant_id uuid, description text, capabilities text[], knowledge_domains text[],
  profile_revision integer, active boolean
)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  caller public.participants%rowtype;
  target public.participants%rowtype;
  locked_id uuid;
  sentence text := pg_catalog.btrim(p_description, E' \t\r\n');
  topics text[];
begin
  outcome := 'forbidden';
  if private.current_auth_mode() is distinct from 'jwt'
     or private.current_principal_kind() is distinct from 'human'
     or private.is_active_principal() is not true then
    return next;
    return;
  end if;
  if p_participant_id is null or p_expected_revision is null or p_expected_revision < 0
     or (p_description is not null and pg_catalog.char_length(sentence) not between 1 and 2000)
     or p_knowledge_domains is null
     or exists (
       select 1 from pg_catalog.unnest(p_knowledge_domains) as given(topic)
        where given.topic is null or given.topic !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$'
     ) then
    outcome := 'invalid_input';
    return next;
    return;
  end if;
  select coalesce(pg_catalog.array_agg(distinct given.topic collate "C" order by given.topic collate "C"), '{}'::text[])
    into topics
    from pg_catalog.unnest(p_knowledge_domains) as given(topic);
  if pg_catalog.cardinality(topics) > 32 then
    outcome := 'invalid_input';
    return next;
    return;
  end if;

  for locked_id in select distinct id from pg_catalog.unnest(array[actor, p_participant_id]) as ids(id) order by id asc
  loop
    if locked_id = actor then
      select * into caller from public.participants p
        where p.workspace_id = w and p.id = actor for share;
    else
      select * into target from public.participants p
        where p.workspace_id = w and p.id = p_participant_id for no key update;
    end if;
  end loop;

  if caller.kind is distinct from 'human' or caller.revoked_at is not null
     or private.is_active_principal() is not true or actor = p_participant_id then
    return next;
    return;
  end if;
  if target.id is null or target.revoked_at is not null then
    outcome := 'participant_unavailable';
    return next;
    return;
  end if;
  if ((target.kind = 'agent' and target.owner_participant_id = actor)
      or (caller.role in ('owner', 'admin') and target.kind in ('agent', 'service'))) is not true then
    return next;
    return;
  end if;
  if p_expected_revision <> target.profile_revision then
    outcome := 'stale_revision';
    return next;
    return;
  end if;
  if (target.description, target.knowledge_domains) is distinct from (sentence, topics) then
    update public.participants p
       set description = sentence, knowledge_domains = topics,
           profile_revision = p.profile_revision + 1, updated_at = pg_catalog.clock_timestamp()
     where p.workspace_id = w and p.id = target.id
     returning p.* into target;
  end if;
  return query select 'ok'::text, target.id, target.handle, target.display_name, target.kind, target.role,
    target.owner_participant_id, target.description, target.capabilities, target.knowledge_domains, target.profile_revision, true;
end;
$$;

grant create on schema private to nech_knowledge_writer;
alter function private.describe_agent_in_tx(uuid, text, text[], integer) owner to nech_knowledge_writer;
revoke create on schema private from nech_knowledge_writer;
revoke all on function private.describe_agent_in_tx(uuid, text, text[], integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;
grant execute on function private.describe_agent_in_tx(uuid, text, text[], integer) to nech_tenant;

reset lock_timeout;
