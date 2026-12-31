set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table private.pending_answers, public.messages in access exclusive mode;
      lock table public.participants, public.channels in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

alter table public.messages add column if not exists sync_external boolean not null default true;
alter table public.messages add column if not exists external_sync_id uuid;
alter table private.pending_answers add column if not exists sync_external boolean not null default true;
create index if not exists pending_answers_internal_message_idx on private.pending_answers(workspace_id,message_id)
  where not sync_external and message_id is not null;
do $$ begin
  if not exists (select from pg_constraint where conrelid='public.messages'::regclass and conname='messages_no_echo') then
    alter table public.messages add constraint messages_no_echo check (external_sync_id is null or not sync_external) not valid;
  end if;
end $$;

create table if not exists public.channel_syncs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  provider text not null check (provider in ('slack','github','linear')),
  display_name text not null check (char_length(display_name) between 1 and 80),
  target_ref text not null,
  team boolean not null default false check (not team or provider='linear'),
  direction text not null default 'two_way' check (direction in ('two_way','outbound','inbound')),
  ai_sync_mode text not null default 'hold' check (ai_sync_mode in ('hold','auto','skip')),
  status text not null default 'active' check (status in ('active','paused','disabled')),
  created_by_participant_id uuid not null,
  updated_by_participant_id uuid not null,
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, conversation_id, id),
  foreign key (workspace_id, conversation_id) references public.channels (workspace_id, conversation_id) on delete cascade,
  foreign key (workspace_id, created_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  foreign key (workspace_id, updated_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  check ((status='disabled') = (disabled_at is not null)),
  check (case provider
    when 'slack' then target_ref collate "C" ~ '^[CG][A-Z0-9]{8,20}$'
    when 'github' then length(target_ref)<=255 and target_ref collate "C" ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:#[1-9][0-9]{0,9})?$'
      and target_ref !~ '(^|/)[.]{1,2}($|/|#)'
    when 'linear' then target_ref collate "C" ~ '^[A-Za-z0-9_-]{2,64}$' end)
);
create unique index if not exists channel_syncs_target_key on public.channel_syncs (workspace_id, conversation_id, provider, target_ref) where status <> 'disabled';

create table if not exists private.channel_sync_credentials (
  id uuid primary key,
  workspace_id uuid not null,
  sync_id uuid not null,
  credential_kind text not null check (credential_kind in ('api_token','webhook_secret')),
  version integer not null default 1 check (version>=1),
  key_id text not null check (key_id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  iv bytea not null check (octet_length(iv)=12),
  ciphertext bytea not null check (octet_length(ciphertext) between 16 and 512),
  auth_tag bytea not null check (octet_length(auth_tag)=16),
  created_by_participant_id uuid not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, sync_id, credential_kind),
  foreign key (workspace_id, sync_id) references public.channel_syncs (workspace_id, id) on delete cascade
);

create table if not exists public.channel_sync_thread_links (
  workspace_id uuid not null,
  conversation_id uuid not null,
  sync_id uuid not null,
  thread_root_message_id uuid not null,
  external_thread_id text not null check (length(external_thread_id) between 1 and 128),
  primary key (workspace_id, sync_id, thread_root_message_id),
  unique (workspace_id, sync_id, external_thread_id),
  foreign key (workspace_id, conversation_id, sync_id) references public.channel_syncs (workspace_id, conversation_id, id) on delete cascade,
  foreign key (workspace_id, conversation_id, thread_root_message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade
);

create table if not exists public.channel_sync_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  sync_id uuid not null,
  message_id uuid not null,
  sender_participant_id uuid not null,
  status text not null check (status in ('awaiting_approval','pending','leased','sent','skipped','dead_letter')),
  attempt integer not null default 0 check (attempt between 0 and 6),
  lease_token uuid,
  lease_expires_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  approved_by_participant_id uuid,
  approved_at timestamptz,
  rejected_by_participant_id uuid,
  rejected_at timestamptz,
  provider_message_id text,
  last_failure_code text,
  dead_letter_reason text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, sync_id, message_id),
  foreign key (workspace_id, conversation_id, sync_id) references public.channel_syncs (workspace_id, conversation_id, id) on delete cascade,
  foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  foreign key (workspace_id, sender_participant_id) references public.participants (workspace_id, id) on delete restrict,
  foreign key (workspace_id, approved_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  foreign key (workspace_id, rejected_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  check ((status='leased') = (lease_token is not null) and (status='leased') = (lease_expires_at is not null)),
  check ((status='sent') = (sent_at is not null) and (status='sent') = (provider_message_id is not null)),
  check ((status='skipped') = (rejected_at is not null) and (status='skipped') = (rejected_by_participant_id is not null)),
  check ((approved_at is null) = (approved_by_participant_id is null) and (approved_at is null or status not in ('awaiting_approval','skipped'))),
  check ((status='dead_letter') = (dead_letter_reason is not null))
);
create index if not exists channel_sync_due_idx on public.channel_sync_deliveries (next_attempt_at,id) where status='pending';
create index if not exists channel_sync_waiting_idx on public.channel_sync_deliveries (workspace_id,status,created_at);

create table if not exists private.channel_sync_replays (
  workspace_id uuid not null,
  sync_id uuid not null,
  event_id text not null check (length(event_id) between 1 and 256),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  primary key (workspace_id, sync_id, event_id),
  unique (workspace_id, sync_id, digest),
  foreign key (workspace_id, sync_id) references public.channel_syncs (workspace_id, id) on delete cascade
);

alter table public.channel_syncs enable row level security;
alter table public.channel_syncs force row level security;
revoke all on table public.channel_syncs from public, anon, authenticated, service_role, nech_tenant, nech_worker;
create or replace trigger channel_syncs_billing_guard after insert or update on public.channel_syncs
  for each row execute function private.billing_guard_write();
grant select, insert, update on table public.channel_syncs to nech_adapter_writer;
drop policy if exists channel_syncs_writer on public.channel_syncs;
create policy channel_syncs_writer on public.channel_syncs for all to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());
grant select, delete on table public.channel_syncs to nech_compliance_writer;
drop policy if exists channel_syncs_compliance on public.channel_syncs;
create policy channel_syncs_compliance on public.channel_syncs for select to nech_compliance_writer
  using (workspace_id = private.current_workspace_id());
drop policy if exists channel_syncs_delete on public.channel_syncs;
create policy channel_syncs_delete on public.channel_syncs for delete to nech_compliance_writer
  using (workspace_id = private.current_workspace_id() and private.compliance_finalize_allowed(workspace_id));
grant select on table public.channel_syncs to nech_auth_helper;
drop policy if exists channel_syncs_lookup on public.channel_syncs;
create policy channel_syncs_lookup on public.channel_syncs for select to nech_auth_helper using (true);

alter table private.channel_sync_credentials enable row level security;
alter table private.channel_sync_credentials force row level security;
revoke all on table private.channel_sync_credentials from public, anon, authenticated, service_role, nech_tenant, nech_worker;
create or replace trigger channel_sync_credentials_billing_guard after insert or update on private.channel_sync_credentials
  for each row execute function private.billing_guard_write();
grant select, insert, update on table private.channel_sync_credentials to nech_adapter_writer;
drop policy if exists channel_sync_credentials_writer on private.channel_sync_credentials;
create policy channel_sync_credentials_writer on private.channel_sync_credentials for all to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());
grant select, delete on table private.channel_sync_credentials to nech_compliance_writer;
drop policy if exists channel_sync_credentials_compliance on private.channel_sync_credentials;
create policy channel_sync_credentials_compliance on private.channel_sync_credentials for select to nech_compliance_writer
  using (workspace_id = private.current_workspace_id());
drop policy if exists channel_sync_credentials_delete on private.channel_sync_credentials;
create policy channel_sync_credentials_delete on private.channel_sync_credentials for delete to nech_compliance_writer
  using (workspace_id = private.current_workspace_id() and private.compliance_finalize_allowed(workspace_id));

alter table public.channel_sync_thread_links enable row level security;
alter table public.channel_sync_thread_links force row level security;
revoke all on table public.channel_sync_thread_links from public, anon, authenticated, service_role, nech_tenant, nech_worker;
create or replace trigger channel_sync_thread_links_billing_guard after insert or update on public.channel_sync_thread_links
  for each row execute function private.billing_guard_write();
grant select, insert, update on table public.channel_sync_thread_links to nech_adapter_writer;
drop policy if exists channel_sync_thread_links_writer on public.channel_sync_thread_links;
create policy channel_sync_thread_links_writer on public.channel_sync_thread_links for all to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());
grant select, delete on table public.channel_sync_thread_links to nech_compliance_writer;
drop policy if exists channel_sync_thread_links_compliance on public.channel_sync_thread_links;
create policy channel_sync_thread_links_compliance on public.channel_sync_thread_links for select to nech_compliance_writer
  using (workspace_id = private.current_workspace_id());
drop policy if exists channel_sync_thread_links_delete on public.channel_sync_thread_links;
create policy channel_sync_thread_links_delete on public.channel_sync_thread_links for delete to nech_compliance_writer
  using (workspace_id = private.current_workspace_id() and private.compliance_finalize_allowed(workspace_id));

alter table public.channel_sync_deliveries enable row level security;
alter table public.channel_sync_deliveries force row level security;
revoke all on table public.channel_sync_deliveries from public, anon, authenticated, service_role, nech_tenant, nech_worker;
create or replace trigger channel_sync_deliveries_billing_guard after insert or update on public.channel_sync_deliveries
  for each row execute function private.billing_guard_write();
grant select, insert, update on table public.channel_sync_deliveries to nech_adapter_writer;
drop policy if exists channel_sync_deliveries_writer on public.channel_sync_deliveries;
create policy channel_sync_deliveries_writer on public.channel_sync_deliveries for all to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());
grant select, delete on table public.channel_sync_deliveries to nech_compliance_writer;
drop policy if exists channel_sync_deliveries_compliance on public.channel_sync_deliveries;
create policy channel_sync_deliveries_compliance on public.channel_sync_deliveries for select to nech_compliance_writer
  using (workspace_id = private.current_workspace_id());
drop policy if exists channel_sync_deliveries_delete on public.channel_sync_deliveries;
create policy channel_sync_deliveries_delete on public.channel_sync_deliveries for delete to nech_compliance_writer
  using (workspace_id = private.current_workspace_id() and private.compliance_finalize_allowed(workspace_id));
grant select on table public.channel_sync_deliveries to nech_auth_helper;
drop policy if exists channel_sync_deliveries_lookup on public.channel_sync_deliveries;
create policy channel_sync_deliveries_lookup on public.channel_sync_deliveries for select to nech_auth_helper using (true);

alter table private.channel_sync_replays enable row level security;
alter table private.channel_sync_replays force row level security;
revoke all on table private.channel_sync_replays from public, anon, authenticated, service_role, nech_tenant, nech_worker;
create or replace trigger channel_sync_replays_billing_guard after insert or update on private.channel_sync_replays
  for each row execute function private.billing_guard_write();
grant select, insert, update on table private.channel_sync_replays to nech_adapter_writer;
drop policy if exists channel_sync_replays_writer on private.channel_sync_replays;
create policy channel_sync_replays_writer on private.channel_sync_replays for all to nech_adapter_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());
grant select, delete on table private.channel_sync_replays to nech_compliance_writer;
drop policy if exists channel_sync_replays_compliance on private.channel_sync_replays;
create policy channel_sync_replays_compliance on private.channel_sync_replays for select to nech_compliance_writer
  using (workspace_id = private.current_workspace_id());
drop policy if exists channel_sync_replays_delete on private.channel_sync_replays;
create policy channel_sync_replays_delete on private.channel_sync_replays for delete to nech_compliance_writer
  using (workspace_id = private.current_workspace_id() and private.compliance_finalize_allowed(workspace_id));

grant select on table public.channel_syncs to nech_tenant;
drop policy if exists channel_syncs_member on public.channel_syncs;
create policy channel_syncs_member on public.channel_syncs for select to nech_tenant using (
  workspace_id = (select private.current_workspace_id() as current_workspace_id)
  and (select private.has_scope('messages:read') as has_scope)
  and (select private.current_principal_kind() as current_principal_kind) = any (array['human','machine'])
  and (conversation_id in (select private.member_conversation_ids() as member_conversation_ids) or (select private.is_workspace_admin() as is_workspace_admin))
);
grant select (owner_participant_id) on table public.participants to nech_adapter_writer;
grant select (sync_external) on table public.messages to nech_tenant;
grant select (redacted_at, sync_external, revision_count) on table public.messages to nech_adapter_writer;
grant execute on function private.can_manage_channel(uuid,uuid) to nech_adapter_writer;
grant execute on function private.may_act_as_participant(uuid,text,text,uuid) to nech_adapter_writer;

create or replace function private.can_decide_channel_sync(c uuid, sender uuid)
returns boolean language sql security definer set search_path = '' as $$
  select private.current_principal_kind()='human' and private.is_active_principal()
    and not private.is_sandbox_credential()
    and (private.is_workspace_admin() or private.can_manage_channel(private.current_workspace_id(),c)
      or exists(select from public.participants p where p.workspace_id=private.current_workspace_id()
        and p.id=sender and p.revoked_at is null
        and private.may_act_as_participant(private.current_participant_id(),null,p.kind,p.owner_participant_id)))
$$;

create or replace function private.lock_channel_sync_actor(c uuid, sender uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p uuid:=private.current_participant_id();
  w uuid:=private.current_workspace_id();
begin
  perform 1 from public.participants where workspace_id=w and id in (p,sender) order by id for share;
  perform 1 from public.conversation_members where workspace_id=w and conversation_id=c and participant_id=p for share;
end $$;

create or replace function private.configure_channel_sync_in_tx(op text, data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w uuid:=private.current_workspace_id();
  actor uuid:=private.current_participant_id();
  c uuid:=(data->>'conversationId')::uuid;
  s public.channel_syncs%rowtype;
  cred jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(8891,pg_catalog.hashtext(w::text));
  if op <> 'create' then
    select * into s from public.channel_syncs where workspace_id=w and id=(data->>'syncId')::uuid for update;
    if not found then return '{"outcome":"forbidden"}'; end if;
    c:=s.conversation_id;
  end if;
  perform private.lock_channel_sync_actor(c,null);
  if private.can_decide_channel_sync(c,null) is not true or not exists(
    select from public.channels where workspace_id=w and conversation_id=c
  ) then return '{"outcome":"forbidden"}'; end if;
  if op='create' then
    if (select count(*)>=50 or count(*) filter(where conversation_id=c)>=10 from public.channel_syncs
        where workspace_id=w and status<>'disabled') then return '{"outcome":"conflict"}'; end if;
    insert into public.channel_syncs(workspace_id,conversation_id,provider,display_name,target_ref,team,direction,ai_sync_mode,
      created_by_participant_id,updated_by_participant_id)
      values(w,c,data->>'provider',data->>'displayName',data->>'targetRef',coalesce((data->>'team')::boolean,false),
        coalesce(data->>'direction','two_way'),coalesce(data->>'aiSyncMode','hold'),actor,actor)
      returning * into s;
  elsif s.status='disabled' then return '{"outcome":"conflict"}';
  elsif op='update' then
    update public.channel_syncs set display_name=coalesce(data->>'displayName',display_name),
      direction=coalesce(data->>'direction',direction), ai_sync_mode=coalesce(data->>'aiSyncMode',ai_sync_mode),
      status=coalesce(data->>'status',status),disabled_at=case when data->>'status'='disabled' then now() end,
      updated_by_participant_id=actor,updated_at=clock_timestamp() where workspace_id=w and id=s.id returning * into s;
  elsif op='setCredentials' then
    for cred in select value from jsonb_array_elements(data->'sealed') loop
      insert into private.channel_sync_credentials as old(id,workspace_id,sync_id,credential_kind,key_id,iv,ciphertext,auth_tag,created_by_participant_id)
      values ((cred->>'id')::uuid,w,s.id,cred->>'kind',cred->>'keyId',decode(cred->>'iv','hex'),
        decode(cred->>'ciphertext','hex'),decode(cred->>'authTag','hex'),actor)
      on conflict (workspace_id,sync_id,credential_kind) do update set id=excluded.id, version=old.version+1,
        key_id=excluded.key_id,iv=excluded.iv,ciphertext=excluded.ciphertext,auth_tag=excluded.auth_tag,
        created_by_participant_id=actor,created_at=now();
    end loop;
  else return '{"outcome":"invalid"}';
  end if;
  return jsonb_build_object('outcome','ok','id',s.id);
exception when unique_violation then return '{"outcome":"conflict"}';
  when check_violation or not_null_violation then return '{"outcome":"invalid"}';
end $$;

create or replace function private.channel_sync_post_flag()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('nech.sync_external',true)='false' then new.sync_external:=false; end if;
  if tg_table_name='messages' then
    new.external_sync_id:=nullif(current_setting('nech.external_sync_id',true),'')::uuid;
    if new.external_sync_id is not null or exists (
      select from private.pending_answers a where a.workspace_id=new.workspace_id and a.message_id=new.id and not a.sync_external
    ) then new.sync_external:=false; end if;
  end if;
  return new;
end $$;
create or replace trigger pending_channel_sync_flag before insert on private.pending_answers
  for each row execute function private.channel_sync_post_flag();
create or replace trigger message_channel_sync_flag before insert on public.messages
  for each row execute function private.channel_sync_post_flag();

create or replace function private.enqueue_channel_syncs()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.channel_sync_deliveries(workspace_id,conversation_id,sync_id,message_id,sender_participant_id,status)
    select s.workspace_id,s.conversation_id,s.id,new.id,p.id,
      case when p.kind='human' or s.ai_sync_mode='auto' then 'pending' else 'awaiting_approval' end
    from public.channel_syncs s join public.participants p on p.workspace_id=s.workspace_id and p.id=new.sender_participant_id
    where s.workspace_id=new.workspace_id and s.conversation_id=new.conversation_id and s.status='active'
      and s.direction in ('two_way','outbound')
      and (p.kind='human' or (p.kind in ('agent','service') and s.ai_sync_mode<>'skip'))
    on conflict do nothing;
  return new;
end $$;
create or replace trigger message_channel_sync_enqueue after insert on public.messages
  for each row when ((new.sync_external and (new.deleted_at is null) and (new.redacted_at is null) and (new.kind = 'message'::text)))
  execute function private.enqueue_channel_syncs();

create or replace function private.list_channel_sync_deliveries_in_tx(data jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'conversationId',d.conversation_id,'syncId',d.sync_id,'messageId',d.message_id,
    'senderParticipantId',d.sender_participant_id,'status',d.status,'attempt',d.attempt,
    'providerMessageId',d.provider_message_id,'approvedByParticipantId',d.approved_by_participant_id,
    'rejectedByParticipantId',d.rejected_by_participant_id,'lastFailureCode',d.last_failure_code,
    'createdAt',d.created_at) order by d.created_at desc,d.id),'[]') from (
    select * from public.channel_sync_deliveries
    where workspace_id=private.current_workspace_id()
      and (data->>'syncId' is null or sync_id=(data->>'syncId')::uuid)
      and (data->>'status' is null or status=data->>'status')
      and private.can_decide_channel_sync(conversation_id,sender_participant_id)
    order by created_at desc,id limit 100 offset coalesce((data->>'offset')::int,0)
  ) d
$$;

create or replace function private.decide_channel_sync_delivery(did uuid, approve boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w uuid:=private.current_workspace_id();
  p uuid:=private.current_participant_id();
  d public.channel_sync_deliveries%rowtype;
begin
  select * into d from public.channel_sync_deliveries where workspace_id=w and id=did for update;
  if not found then return '{"outcome":"forbidden"}'; end if;
  perform private.lock_channel_sync_actor(d.conversation_id,d.sender_participant_id);
  if private.can_decide_channel_sync(d.conversation_id,d.sender_participant_id) is not true
    then return '{"outcome":"forbidden"}'; end if;
  if not approve and d.status='skipped' then return jsonb_build_object('outcome','ok','id',did); end if;
  if d.status<>'awaiting_approval' then return '{"outcome":"conflict"}'; end if;
  if approve then
    perform 1 from public.channel_syncs s join public.messages m on m.workspace_id=s.workspace_id and m.conversation_id=s.conversation_id
      where s.workspace_id=w and s.id=d.sync_id and s.status='active' and s.direction<>'inbound' and d.expires_at>now()
      and m.id=d.message_id and m.deleted_at is null and m.redacted_at is null and m.sync_external and m.revision_count=0 for share of s;
    if not found or not private.lock_channel_sync_message(d.message_id) then return '{"outcome":"conflict"}'; end if;
    update public.channel_sync_deliveries set status='pending', approved_by_participant_id=p,approved_at=now()
      where workspace_id=w and id=did and status='awaiting_approval';
  else
    update public.channel_sync_deliveries set status='skipped', rejected_by_participant_id=p,rejected_at=now()
      where workspace_id=w and id=did and status='awaiting_approval';
  end if;
  return jsonb_build_object('outcome','ok','id',did);
end $$;
create or replace function private.approve_channel_sync_delivery_in_tx(p_delivery_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.decide_channel_sync_delivery(p_delivery_id,true)
$$;
create or replace function private.reject_channel_sync_delivery_in_tx(p_delivery_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.decide_channel_sync_delivery(p_delivery_id,false)
$$;

create or replace function private.channel_sync_workspace(sid uuid)
returns uuid language sql security definer set search_path = '' as $$
  select workspace_id from public.channel_syncs where id=sid and status='active' and direction<>'outbound'
$$;

create or replace function private.channel_sync_envelope(sid uuid, purpose text)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('id',id,'keyId',key_id,'iv',encode(iv,'hex'),'ciphertext',encode(ciphertext,'hex'),'authTag',encode(auth_tag,'hex'))
  from private.channel_sync_credentials
  where workspace_id=private.current_workspace_id() and sync_id=sid and credential_kind=purpose
$$;

create or replace function private.channel_sync_intake(sid uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w uuid:=private.channel_sync_workspace(sid);
begin
  if w is null then return null; end if;
  perform set_config('nech.workspace_id',w::text,true);
  return (select jsonb_build_object('workspaceId',w,'provider',provider,'targetRef',target_ref,'team',team,
    'envelope',private.channel_sync_envelope(sid,'webhook_secret'))
    from public.channel_syncs where workspace_id=w and id=sid and status='active' and direction<>'outbound');
end $$;

create or replace function private.channel_sync_service(sid uuid, provider text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select from public.participants where workspace_id=private.current_workspace_id() and id=sid and kind='service' and revoked_at is null) then
    insert into public.participants(workspace_id,id,kind,role,display_name,handle)
      values(private.current_workspace_id(),sid,'service','member','External '||provider,'sync-'||left(replace(sid::text,'-',''),27));
  end if;
end $$;

grant execute on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid, text) to nech_adapter_writer;

create or replace function private.apply_channel_sync_event(sid uuid, key_id uuid, event jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  w uuid:=private.channel_sync_workspace(sid);
  s public.channel_syncs%rowtype;
  root uuid;
  mid uuid:=gen_random_uuid();
begin
  if w is null then return 'inactive'; end if;
  perform set_config('nech.workspace_id',w::text,true);
  select * into s from public.channel_syncs where workspace_id=w and id=sid and status='active' and direction<>'outbound' for update;
  if not found or (private.channel_sync_envelope(sid,'webhook_secret')->>'id')::uuid is distinct from key_id or key_id is null
    then return 'inactive'; end if;
  select thread_root_message_id into root from public.channel_sync_thread_links
    where workspace_id=w and sync_id=sid and external_thread_id=event->>'thread';
  if event->>'linkedOnly'='true' and root is null then return 'ignored'; end if;
  insert into private.channel_sync_replays(workspace_id,sync_id,event_id,digest)
    values (w,sid,event->>'eventId',event->>'digest') on conflict do nothing;
  if not found then return 'duplicate'; end if;
  perform private.channel_sync_service(sid,s.provider);
  perform set_config('nech.participant_id',sid::text,true),set_config('nech.principal_kind','machine',true),
    set_config('nech.external_sync_id',sid::text,true),set_config('nech.sync_external','false',true);
  perform private.append_message_core_with_refs_in_tx(s.conversation_id,sid,mid,'sync:'||mid::text,event->>'digest',
    jsonb_build_array(jsonb_build_object('type','text','text',event->>'text')),'message',null,null,null,null,root,false,'{}');
  if root is null then
    insert into public.channel_sync_thread_links values(w,s.conversation_id,sid,mid,event->>'thread');
  end if;
  return 'posted';
end $$;

create or replace function private.due_channel_sync_deliveries()
returns table(workspace_id uuid,delivery_id uuid) language sql security definer set search_path = '' as $$
  select d.workspace_id,d.id from public.channel_sync_deliveries d join public.channel_syncs s
    on s.workspace_id=d.workspace_id and s.id=d.sync_id
   where ((d.status='pending' and d.next_attempt_at<=now()) or (d.status='leased' and d.lease_expires_at<=now()))
     and s.status='active' and s.direction<>'inbound' and private.is_workspace_writable(d.workspace_id)
   order by d.next_attempt_at,d.id limit 100
$$;

create or replace function private.lease_channel_sync_delivery(w uuid,did uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  token uuid;
begin
  perform set_config('nech.workspace_id',w::text,true);
  update public.channel_sync_deliveries set status='pending',lease_token=null,lease_expires_at=null
    where workspace_id=w and id=did and status='leased' and lease_expires_at<=now();
  update public.channel_sync_deliveries set status='dead_letter',dead_letter_reason='expired'
    where workspace_id=w and id=did and status='pending' and (expires_at<=now() or attempt>=6);
  update public.channel_sync_deliveries d set status='leased',attempt=attempt+1,lease_token=gen_random_uuid(),lease_expires_at=now()+interval '2 minutes'
    where workspace_id=w and id=did and status='pending' and next_attempt_at<=now()
      and exists(select from public.channel_syncs s where s.id=d.sync_id and s.workspace_id=w and s.status='active' and s.direction<>'inbound')
    returning lease_token into token;
  return token;
end $$;

create or replace function private.lock_channel_sync_message(mid uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.messages where workspace_id=private.current_workspace_id() and id=mid and deleted_at is null
    and redacted_at is null and sync_external and revision_count=0 for share;
  return found;
end $$;

create or replace function private.read_channel_sync_delivery(w uuid,did uuid,token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.channel_sync_deliveries%rowtype;
  s public.channel_syncs%rowtype;
  m record;
  linked text;
begin
  perform set_config('nech.workspace_id',w::text,true);
  select * into d from public.channel_sync_deliveries where workspace_id=w and id=did and status='leased' and lease_token=token for update;
  if not found then return null; end if;
  select * into s from public.channel_syncs where workspace_id=w and id=d.sync_id and status='active' and direction<>'inbound' for update;
  if not found or not private.is_workspace_writable(w) or d.expires_at<=clock_timestamp() or d.lease_expires_at<=clock_timestamp()
    or not private.lock_channel_sync_message(d.message_id) then return null; end if;
  select thread_root_message_id,blocks into m from public.messages where workspace_id=w and id=d.message_id;
  if not found then return null; end if;
  select external_thread_id into linked from public.channel_sync_thread_links
    where workspace_id=w and sync_id=s.id and thread_root_message_id=coalesce(m.thread_root_message_id,d.message_id);
  if linked is null and m.thread_root_message_id is not null and exists(
    select from public.channel_sync_deliveries where workspace_id=w and sync_id=s.id and message_id=m.thread_root_message_id and status in ('pending','leased')
  ) then return '{"waiting":true}'; end if;
  return jsonb_build_object('syncId',s.id,'provider',s.provider,'targetRef',s.target_ref,'team',s.team,
    'envelope',private.channel_sync_envelope(s.id,'api_token'),'thread',linked,
    'text',(select string_agg(b->>'text',E'\n' order by n) from jsonb_array_elements(m.blocks) with ordinality a(b,n) where b->>'type'='text'));
end $$;

create or replace function private.finish_channel_sync_delivery(w uuid,did uuid,token uuid,result jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.channel_sync_deliveries%rowtype;
  sent boolean:=result->>'id' is not null;
  retry boolean;
begin
  perform set_config('nech.workspace_id',w::text,true);
  select * into d from public.channel_sync_deliveries where workspace_id=w and id=did and status='leased' and lease_token=token for update;
  if not found then return; end if;
  retry:=not sent and result->>'retry'='true' and d.attempt<6 and d.expires_at>now();
  if sent and nullif(result->>'thread','') is not null then
    insert into public.channel_sync_thread_links
      select w,d.conversation_id,d.sync_id,coalesce(m.thread_root_message_id,m.id),result->>'thread'
      from public.messages m where m.workspace_id=w and m.id=d.message_id on conflict do nothing;
  end if;
  update public.channel_sync_deliveries set status=case when sent then 'sent' when retry then 'pending' else 'dead_letter' end,
    last_failure_code=result->>'code',lease_token=null,lease_expires_at=null,
    next_attempt_at=now()+make_interval(secs=>30*power(2,d.attempt-1)),
    dead_letter_reason=case when not sent and not coalesce(retry,false) then result->>'code' end,
    sent_at=case when sent then now() end,provider_message_id=result->>'id'
    where workspace_id=w and id=did and status='leased' and lease_token=token;
end $$;
grant create on schema private to nech_adapter_writer, nech_message_writer, nech_connection_writer, nech_auth_helper, nech_knowledge_writer;
alter function private.lock_channel_sync_actor(uuid,uuid) owner to nech_message_writer;
revoke all on function private.lock_channel_sync_actor(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.lock_channel_sync_actor(uuid,uuid) to nech_adapter_writer;
alter function private.can_decide_channel_sync(uuid,uuid) owner to nech_adapter_writer;
revoke all on function private.can_decide_channel_sync(uuid,uuid) from public, anon, authenticated, service_role;
alter function private.configure_channel_sync_in_tx(text,jsonb) owner to nech_adapter_writer;
revoke all on function private.configure_channel_sync_in_tx(text,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.configure_channel_sync_in_tx(text,jsonb) to nech_tenant;
alter function private.channel_sync_post_flag() owner to nech_knowledge_writer;
revoke all on function private.channel_sync_post_flag() from public, anon, authenticated, service_role;
alter function private.enqueue_channel_syncs() owner to nech_adapter_writer;
revoke all on function private.enqueue_channel_syncs() from public, anon, authenticated, service_role;
alter function private.list_channel_sync_deliveries_in_tx(jsonb) owner to nech_adapter_writer;
revoke all on function private.list_channel_sync_deliveries_in_tx(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.list_channel_sync_deliveries_in_tx(jsonb) to nech_tenant;
alter function private.decide_channel_sync_delivery(uuid,boolean) owner to nech_adapter_writer;
revoke all on function private.decide_channel_sync_delivery(uuid,boolean) from public, anon, authenticated, service_role;
alter function private.approve_channel_sync_delivery_in_tx(uuid) owner to nech_adapter_writer;
revoke all on function private.approve_channel_sync_delivery_in_tx(uuid) from public, anon, authenticated, service_role;
grant execute on function private.approve_channel_sync_delivery_in_tx(uuid) to nech_tenant;
alter function private.reject_channel_sync_delivery_in_tx(uuid) owner to nech_adapter_writer;
revoke all on function private.reject_channel_sync_delivery_in_tx(uuid) from public, anon, authenticated, service_role;
grant execute on function private.reject_channel_sync_delivery_in_tx(uuid) to nech_tenant;
alter function private.channel_sync_workspace(uuid) owner to nech_auth_helper;
revoke all on function private.channel_sync_workspace(uuid) from public, anon, authenticated, service_role;
grant execute on function private.channel_sync_workspace(uuid) to nech_adapter_writer;
alter function private.channel_sync_envelope(uuid,text) owner to nech_adapter_writer;
revoke all on function private.channel_sync_envelope(uuid,text) from public, anon, authenticated, service_role;
alter function private.channel_sync_intake(uuid) owner to nech_adapter_writer;
revoke all on function private.channel_sync_intake(uuid) from public, anon, authenticated, service_role;
grant execute on function private.channel_sync_intake(uuid) to nech_runtime;
alter function private.channel_sync_service(uuid,text) owner to nech_connection_writer;
revoke all on function private.channel_sync_service(uuid,text) from public, anon, authenticated, service_role;
grant execute on function private.channel_sync_service(uuid,text) to nech_adapter_writer;
alter function private.apply_channel_sync_event(uuid,uuid,jsonb) owner to nech_adapter_writer;
revoke all on function private.apply_channel_sync_event(uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.apply_channel_sync_event(uuid,uuid,jsonb) to nech_runtime;
alter function private.due_channel_sync_deliveries() owner to nech_auth_helper;
revoke all on function private.due_channel_sync_deliveries() from public, anon, authenticated, service_role;
grant execute on function private.due_channel_sync_deliveries() to nech_worker_runtime;
alter function private.lease_channel_sync_delivery(uuid,uuid) owner to nech_adapter_writer;
revoke all on function private.lease_channel_sync_delivery(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.lease_channel_sync_delivery(uuid,uuid) to nech_worker_runtime;
alter function private.lock_channel_sync_message(uuid) owner to nech_message_writer;
revoke all on function private.lock_channel_sync_message(uuid) from public, anon, authenticated, service_role;
grant execute on function private.lock_channel_sync_message(uuid) to nech_adapter_writer;
alter function private.read_channel_sync_delivery(uuid,uuid,uuid) owner to nech_adapter_writer;
revoke all on function private.read_channel_sync_delivery(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.read_channel_sync_delivery(uuid,uuid,uuid) to nech_worker_runtime;
alter function private.finish_channel_sync_delivery(uuid,uuid,uuid,jsonb) owner to nech_adapter_writer;
revoke all on function private.finish_channel_sync_delivery(uuid,uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.finish_channel_sync_delivery(uuid,uuid,uuid,jsonb) to nech_worker_runtime;
revoke create on schema private from nech_adapter_writer, nech_message_writer, nech_connection_writer, nech_auth_helper, nech_knowledge_writer;
create or replace function private.finalize_workspace_deletion_in_tx(p_workspace_id uuid)
returns table (outcome text, deleted_rows bigint, finalized_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_w public.workspaces%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_total bigint := 0;
  v_n bigint;
  v_t regclass;
  v_tables regclass[] := array[
    'private.channel_sync_replays', 'private.channel_sync_credentials','public.channel_sync_thread_links','public.channel_sync_deliveries','public.channel_syncs',
    'public.scheduled_messages', 'private.upload_addresses',
    'private.pending_answers', 'private.answer_permissions', 'private.oversight_read_receipts',
    'private.mcp_event_deliveries', 'private.mcp_event_subscriptions',
    'private.ai_usage_events', 'public.handoff_memories', 'public.memory_conflicts', 'public.memory_versions',
    'public.memory_records', 'public.knowledge_responses', 'private.adapter_delivery_attempts', 'private.adapter_replays',
    'public.handoff_transitions', 'public.handoff_items', 'public.handoff_exports', 'private.adapter_link_codes',
    'private.adapter_credentials', 'public.request_transitions', 'public.request_responses', 'public.usage_storage',
    'public.usage_counters', 'public.usage_limits', 'private.oauth_refresh_tokens', 'public.billing_subscriptions',
    'private.oauth_authorization_codes', 'private.connection_secrets', 'private.billing_retired_subscriptions',
    'public.adapter_deliveries', 'private.billing_webhook_events', 'private.delivery_attempts', 'public.deliveries',
    'public.adapter_bindings', 'private.stream_tickets', 'public.inbox_items', 'public.adapters', 'public.outbox_events',
    'public.request_dependencies', 'public.thread_inbox_preferences', 'public.thread_labels', 'public.message_reactions', 'public.message_revisions', 'public.workspace_invites', 'public.channel_instruction_versions',
    'public.message_mentions', 'private.webhook_replays', 'public.audit_events', 'public.approval_decisions',
    'private.message_artefact_refs', 'private.contact_history_selections', 'public.conversation_members',
    'private.policy_buckets', 'private.workflow_budgets', 'private.held_wakes',
    'private.credentials', 'public.connections', 'private.contact_rate_limits', 'public.contacts', 'public.invitations',
    'public.approvals', 'public.messages',
    'public.handoffs', 'public.knowledge_requests', 'public.artefact_versions', 'public.artefacts',
    'private.workspace_connect_limits', 'public.policies', 'public.channels', 'public.requests',
    'public.workspace_exports', 'public.workspace_retention_settings', 'public.conversations', 'public.participants'
  ]::regclass[];
begin
  select * into v_w from public.workspaces w where w.id = p_workspace_id for no key update;
  if not found then
    if exists (select 1 from private.workspace_deletion_receipts r where r.workspace_id = p_workspace_id) then
      return query select 'already_deleted'::text, null::bigint, (select r.finalized_at
        from private.workspace_deletion_receipts r where r.workspace_id = p_workspace_id);
      return;
    end if;
    return query select 'not_found'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if v_w.deletion_due_at is null then
    return query select 'not_scheduled'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if v_w.deletion_due_at > v_now then
    return query select 'not_due'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if exists (
    select 1
      from public.workspace_exports x
     where x.workspace_id = p_workspace_id
       and x.status = 'exporting'
       and x.lease_expires_at > v_now
  ) or exists (
    select 1
      from public.handoff_exports he
     where he.workspace_id = p_workspace_id
       and he.status = 'exporting'
       and he.lease_expires_at > v_now
  ) then
    return query select 'busy'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if v_w.deletion_storage_purged_at is null then
    return query select 'storage_pending'::text, null::bigint, null::timestamptz;
    return;
  end if;

  perform pg_catalog.set_config('nech.workspace_id', p_workspace_id::text, true);
  foreach v_t in array v_tables loop
    execute pg_catalog.format('select pg_catalog.count(*) from %s t where t.workspace_id = $1', v_t)
      into v_n using p_workspace_id;
    v_total := v_total + v_n;
  end loop;

  perform private.begin_compliance_op('finalize', p_workspace_id);
  foreach v_t in array v_tables loop
    execute pg_catalog.format('delete from %s t where t.workspace_id = $1', v_t) using p_workspace_id;
  end loop;

  perform private.end_compliance_op('finalize', p_workspace_id);
  delete from public.workspaces w where w.id = p_workspace_id;
  v_total := v_total + 1;

  insert into private.workspace_deletion_receipts (
    workspace_id, deletion_scheduled_at, deletion_due_at, storage_purged_at, finalized_at, deleted_rows
  ) values (p_workspace_id, v_w.deletion_scheduled_at, v_w.deletion_due_at, v_w.deletion_storage_purged_at, v_now, v_total);
  return query select 'finalized'::text, v_total, v_now;
end;
$$;

grant select (sync_external) on table public.messages to nech_delivery_writer;
create or replace function private.load_delivery_payload_in_tx(
  p_delivery_id uuid,
  p_lease_token bigint
)
returns table (
  delivery_id uuid,
  connection_id uuid,
  recipient_participant_id uuid,
  destination_url text,
  target_active boolean,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  message_json jsonb,
  reply_count integer,
  latest_reply_at timestamptz,
  mentions_json jsonb,
  envelopes_json jsonb,
  payload_mode text,
  pointer_json jsonb,
  transport text,
  provider text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_outbox_id uuid := private.current_outbox_id();
  v_del public.deliveries%rowtype;
  v_outbox public.outbox_events%rowtype;
  v_dest_url text;
  v_mode text;
  v_transport text;
  v_provider text;
  v_pointer jsonb;
  v_target_active boolean := false;
  v_conv_kind text;
  v_channel_slug text;
  v_channel_name text;
  v_msg_json jsonb;
  v_reply_count integer := 0;
  v_latest_reply_at timestamptz;
  v_mentions_json jsonb := '[]'::jsonb;
  v_envelopes_json jsonb := '[]'::jsonb;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null
     or p_delivery_id is null
     or p_lease_token is null then
    return;
  end if;

  select *
    into v_del
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = v_auth_outbox_id
     and d.id = p_delivery_id
     and d.lease_token = p_lease_token
     and d.status = 'leased'
     and d.lease_expires_at > pg_catalog.clock_timestamp();

  if not found then
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = v_del.outbox_id;

  if not found then
    return;
  end if;

  select coalesce(v_outbox.payload_mode_override,c.delivery_payload_mode), c.transport, c.provider
    into v_mode, v_transport, v_provider
    from public.connections c where c.workspace_id = v_workspace_id and c.id = v_del.connection_id;

  select c.destination_url
    into v_dest_url
    from public.connections c
    join public.participants p
      on p.workspace_id = c.workspace_id
     and p.id = c.participant_id
    join public.conversation_members cm
      on cm.workspace_id = p.workspace_id
     and cm.conversation_id = v_outbox.conversation_id
     and cm.participant_id = p.id
   where c.workspace_id = v_workspace_id
     and c.id = v_del.connection_id
     and c.participant_id = v_del.recipient_participant_id
     and c.status = 'active'
     and c.revoked_at is null
     and c.destination_url is not null
     and p.revoked_at is null
     and ((p.kind in ('agent', 'service') and c.contact_id is null)
           or (p.kind = 'external_contact' and c.contact_id is not null
             and private.contact_can_receive_wake(v_workspace_id, v_outbox.conversation_id, p.id, v_outbox.message_id)))
     and cm.revoked_at is null;

  v_target_active := found;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'secretId', e.secret_id,
        'version', e.version,
        'keyId', e.key_id,
        'ivHex', pg_catalog.encode(e.iv, 'hex'),
        'ciphertextHex', pg_catalog.encode(e.ciphertext, 'hex'),
        'authTagHex', pg_catalog.encode(e.auth_tag, 'hex')
      )
      order by e.ord asc
    ),
    '[]'::jsonb
  )
    into v_envelopes_json
    from private.read_outbound_sign_envelopes(v_workspace_id, v_del.connection_id) with ordinality as e(secret_id, version, key_id, iv, ciphertext, auth_tag, ord);

  if v_mode = 'pointer' then
    if v_target_active and v_del.message_id = v_outbox.message_id then
      select ptr into v_pointer from private.load_pointer_wake_in_tx(
        v_workspace_id, v_outbox.conversation_id, v_outbox.message_id) ptr;
    end if;
    return query select v_del.id, v_del.connection_id, v_del.recipient_participant_id,
      v_dest_url, v_pointer is not null, v_outbox.conversation_id,
      null::text, null::text, null::text, null::jsonb, null::integer, null::timestamptz,
      null::jsonb, v_envelopes_json, v_mode, v_pointer, v_transport, v_provider;
    return;
  end if;

  select
    conv.kind,
    ch.slug,
    ch.name
    into v_conv_kind, v_channel_slug, v_channel_name
    from public.conversations conv
    left join public.channels ch
      on ch.workspace_id = conv.workspace_id
     and ch.conversation_id = conv.id
   where conv.workspace_id = v_workspace_id
     and conv.id = v_outbox.conversation_id;

  if v_conv_kind is null then
    return;
  end if;

  select
    pg_catalog.jsonb_build_object(
      'id', m.id,
      'conversationId', m.conversation_id,
      'senderParticipantId', m.sender_participant_id,
      'senderDisplayName', sp.display_name,
      'sequence', m.sequence::text,
      'kind', m.kind,
      'requestId', m.request_id,
      'handoffId', m.handoff_id,
      'knowledgeRequestId', m.knowledge_request_id,
      'correlationId', case when m.deleted_at is null then m.correlation_id end,
      'causationId', case when m.deleted_at is null then m.causation_id end,
      'blocks', m.blocks,
      'postedAt', pg_catalog.to_char(m.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'threadRootMessageId', m.thread_root_message_id,
      'broadcastToChannel', m.broadcast_to_channel,
      'syncExternal', m.sync_external,
      'revisionCount', m.revision_count,
      'editedAt', case when m.edited_at is null then null else pg_catalog.to_char(m.edited_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
      'deletedAt', case when m.deleted_at is null then null else pg_catalog.to_char(m.deleted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
    )
    into v_msg_json
    from public.messages m
    left join public.participants sp
      on sp.workspace_id = m.workspace_id
     and sp.id = m.sender_participant_id
   where m.workspace_id = v_workspace_id
     and m.id = v_del.message_id;

  if v_msg_json is null then
    return;
  end if;

  select
    count(*)::integer,
    max(r.posted_at)
    into v_reply_count, v_latest_reply_at
    from public.messages r
   where r.workspace_id = v_workspace_id
     and r.conversation_id = v_outbox.conversation_id
     and r.thread_root_message_id = v_del.message_id
     and r.deleted_at is null;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'participantId', mm.mentioned_participant_id,
        'displayName', mp.display_name,
        'handle', mp.handle,
        'source', mm.source
      )
      order by mm.mentioned_participant_id asc
    ),
    '[]'::jsonb
  )
    into v_mentions_json
    from public.message_mentions mm
    left join public.participants mp
      on mp.workspace_id = mm.workspace_id
     and mp.id = mm.mentioned_participant_id
   where mm.workspace_id = v_workspace_id
     and mm.message_id = v_del.message_id;

  return query
    select
      v_del.id,
      v_del.connection_id,
      v_del.recipient_participant_id,
      v_dest_url,
      v_target_active,
      v_outbox.conversation_id,
      v_conv_kind,
      v_channel_slug,
      v_channel_name,
      v_msg_json,
      coalesce(v_reply_count, 0),
      v_latest_reply_at,
      v_mentions_json,
      v_envelopes_json,
      'full'::text,
      null::jsonb,
      v_transport,
      v_provider;
end;
$$;

reset lock_timeout;
