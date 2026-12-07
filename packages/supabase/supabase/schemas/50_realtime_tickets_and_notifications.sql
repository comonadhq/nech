do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_ticket_writer') then
    create role nech_ticket_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_ticket_writer from nech_runtime;
revoke nech_ticket_writer from nech_worker_runtime;
grant nech_ticket_writer to postgres with inherit true, set true;

grant usage on schema public to nech_ticket_writer;
grant usage on schema private to nech_ticket_writer;

create table if not exists private.stream_tickets (
  token_hash text primary key,
  workspace_id uuid not null,
  participant_id uuid not null,
  user_id uuid not null,
  conversation_id uuid null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  stream_expires_at timestamptz not null,
  consumed_at timestamptz null,
  constraint stream_tickets_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint stream_tickets_expires_at_check check (
    expires_at > created_at
    and expires_at <= created_at + interval '120 seconds'
    and expires_at <= stream_expires_at
  ),
  constraint stream_tickets_stream_expires_at_check check (
    stream_expires_at > created_at
    and stream_expires_at <= created_at + interval '15 minutes'
  ),
  constraint stream_tickets_participant_fkey foreign key (workspace_id, participant_id) references public.participants (workspace_id, id) on delete cascade,
  constraint stream_tickets_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade
);

create index if not exists stream_tickets_expires_at_idx
  on private.stream_tickets (expires_at);

create or replace function private.issue_stream_ticket(
  p_token_hash text,
  p_conversation_id uuid,
  p_stream_expires_at timestamptz
)
returns table (
  outcome text,
  expires_at timestamptz,
  stream_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
  v_user_id uuid := private.current_user_id();
  v_now timestamptz;
  v_expires_at timestamptz;
  v_max_stream_expires timestamptz;
  v_stream_expires_at timestamptz;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return query select 'invalid_input'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_participant_id is null
     or v_user_id is null
     or not private.is_active_principal()
     or not private.has_scope('messages:read') then
    return query select 'forbidden'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_conversation_id is not null
     and not private.is_conversation_member(v_workspace_id, p_conversation_id) then
    return query select 'conversation_unavailable'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_max_stream_expires := v_now + interval '15 minutes';

  if p_stream_expires_at is null then
    v_stream_expires_at := v_max_stream_expires;
  elsif p_stream_expires_at <= v_now then
    return query select 'expired'::text, null::timestamptz, null::timestamptz;
    return;
  else
    v_stream_expires_at := least(v_max_stream_expires, p_stream_expires_at);
  end if;

  v_expires_at := least(v_now + interval '60 seconds', v_stream_expires_at);

  delete from private.stream_tickets
   where token_hash in (
     select st.token_hash
       from private.stream_tickets st
      where st.expires_at < v_now - interval '5 minutes'
      order by st.expires_at asc, st.token_hash asc
      limit 100
      for update skip locked
   );

  insert into private.stream_tickets (
    token_hash,
    workspace_id,
    participant_id,
    user_id,
    conversation_id,
    created_at,
    expires_at,
    stream_expires_at
  ) values (
    p_token_hash,
    v_workspace_id,
    v_participant_id,
    v_user_id,
    p_conversation_id,
    v_now,
    v_expires_at,
    v_stream_expires_at
  );

  return query select 'ok'::text, v_expires_at, v_stream_expires_at;
end;
$$;

create or replace function private.consume_stream_ticket(
  p_token_hash text,
  p_workspace_id uuid
)
returns table (
  workspace_id uuid,
  participant_id uuid,
  user_id uuid,
  conversation_id uuid,
  stream_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_workspace_id is null then
    return;
  end if;

  return query
  with consumed as (
    update private.stream_tickets st
       set consumed_at = v_now
     where st.token_hash = p_token_hash
       and st.workspace_id = p_workspace_id
       and st.consumed_at is null
       and st.expires_at > v_now
       and st.stream_expires_at > v_now
       and exists (
         select 1
           from public.participants p
          where p.workspace_id = st.workspace_id
            and p.id = st.participant_id
            and p.kind = 'human'
            and p.user_id = st.user_id
            and p.revoked_at is null
       )
       and (
         st.conversation_id is null
         or exists (
           select 1
             from public.conversation_members cm
            where cm.workspace_id = st.workspace_id
              and cm.conversation_id = st.conversation_id
              and cm.participant_id = st.participant_id
              and cm.revoked_at is null
         )
       )
    returning
      st.workspace_id,
      st.participant_id,
      st.user_id,
      st.conversation_id,
      st.stream_expires_at
  )
  select
    c.workspace_id,
    c.participant_id,
    c.user_id,
    c.conversation_id,
    c.stream_expires_at
    from consumed c;
end;
$$;

create or replace function private.notify_realtime_row()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_payload jsonb;
  v_root_message_id uuid;
  v_deleted_at timestamptz;
begin
  if v_table = 'public.messages' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.created',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'm', new.id,
          'r', new.thread_root_message_id,
          's', new.sequence::text
        )
      );
    elsif tg_op = 'UPDATE' then
      if old.deleted_at is null and new.deleted_at is not null then
        v_payload := pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            't', 'message.deleted',
            'w', new.workspace_id,
            'c', new.conversation_id,
            'm', new.id,
            'r', new.thread_root_message_id
          )
        );
      elsif new.blocks is distinct from old.blocks then
        v_payload := pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            't', 'message.updated',
            'w', new.workspace_id,
            'c', new.conversation_id,
            'm', new.id,
            'r', new.thread_root_message_id
          )
        );
      else
        return null;
      end if;
    else
      return null;
    end if;
  elsif v_table = 'public.message_mentions' then
    if tg_op = 'INSERT' then
      select m.thread_root_message_id, m.deleted_at
        into v_root_message_id, v_deleted_at
        from public.messages m
       where m.workspace_id = new.workspace_id
         and m.conversation_id = new.conversation_id
         and m.id = new.message_id;
      if not found or v_deleted_at is not null then
        return null;
      end if;
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'm', new.message_id,
          'r', v_root_message_id
        )
      );
    elsif tg_op = 'DELETE' then
      select m.thread_root_message_id, m.deleted_at
        into v_root_message_id, v_deleted_at
        from public.messages m
       where m.workspace_id = old.workspace_id
         and m.conversation_id = old.conversation_id
         and m.id = old.message_id;
      if not found or v_deleted_at is not null then
        return null;
      end if;
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.updated',
          'w', old.workspace_id,
          'c', old.conversation_id,
          'm', old.message_id,
          'r', v_root_message_id
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.conversation_members' then
    if tg_name = 'conversation_members_notify_realtime_read_cursor' then
      if tg_op = 'UPDATE' and new.last_read_sequence is distinct from old.last_read_sequence then
        v_payload := pg_catalog.jsonb_build_object(
          't', 'read_cursor.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'p', new.participant_id
        );
      else
        return null;
      end if;
    elsif tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'p', new.participant_id
      );
    elsif tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', old.workspace_id,
        'c', old.conversation_id,
        'p', old.participant_id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.role is distinct from old.role) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'p', new.participant_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.conversations' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'conversation.updated',
        'w', old.workspace_id,
        'c', old.id
      );
    elsif tg_op = 'UPDATE' and new.archived_at is distinct from old.archived_at then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'conversation.updated',
        'w', new.workspace_id,
        'c', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.channels' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    elsif tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', old.workspace_id,
        'c', old.conversation_id
      );
    elsif tg_op = 'UPDATE'
      and (
        new.slug is distinct from old.slug
        or new.name is distinct from old.name
        or new.purpose is distinct from old.purpose
        or new.instruction_version is distinct from old.instruction_version
      ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.channel_instruction_versions' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.participants' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.participant',
        'w', old.workspace_id,
        'p', old.id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.role is distinct from old.role) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.participant',
        'w', new.workspace_id,
        'p', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.connections' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.connection',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE' and (new.status is distinct from old.status or new.revoked_at is distinct from old.revoked_at) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.connection',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.contacts' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.contact',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.scopes is distinct from old.scopes) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.contact',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'private.credentials' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.credential',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE'
      and (
        new.revoked_at is distinct from old.revoked_at
        or new.expires_at is distinct from old.expires_at
        or new.scopes is distinct from old.scopes
      ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.credential',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  else
    raise exception 'unexpected realtime trigger table: %', v_table;
  end if;

  perform pg_catalog.pg_notify('nech_realtime', v_payload::text);
  return null;
end;
$$;

create or replace function private.notify_realtime_truncate()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform pg_catalog.pg_notify('nech_realtime', '{"t":"revoke_all"}');
  return null;
end;
$$;

grant create on schema private to nech_ticket_writer;

alter function private.issue_stream_ticket(text, uuid, timestamptz) owner to nech_ticket_writer;
alter function private.consume_stream_ticket(text, uuid) owner to nech_ticket_writer;

revoke create on schema private from nech_ticket_writer;

revoke all on function private.issue_stream_ticket(text, uuid, timestamptz) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.consume_stream_ticket(text, uuid) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer;
revoke all on function private.notify_realtime_row() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.notify_realtime_truncate() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;

grant execute on function private.read_uuid_claim(text) to nech_ticket_writer;
grant execute on function private.current_workspace_id() to nech_ticket_writer;
grant execute on function private.current_participant_id() to nech_ticket_writer;
grant execute on function private.current_user_id() to nech_ticket_writer;
grant execute on function private.current_principal_kind() to nech_ticket_writer;
grant execute on function private.is_active_principal() to nech_ticket_writer;
grant execute on function private.has_scope(text) to nech_ticket_writer;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_ticket_writer;
grant execute on function private.issue_stream_ticket(text, uuid, timestamptz) to nech_tenant;
grant execute on function private.consume_stream_ticket(text, uuid) to nech_runtime;

alter table private.stream_tickets enable row level security;
alter table private.stream_tickets force row level security;

drop policy if exists stream_tickets_select_ticket_writer on private.stream_tickets;
create policy stream_tickets_select_ticket_writer on private.stream_tickets
  for select to nech_ticket_writer
  using (true);

drop policy if exists stream_tickets_insert_ticket_writer on private.stream_tickets;
create policy stream_tickets_insert_ticket_writer on private.stream_tickets
  for insert to nech_ticket_writer
  with check (true);

drop policy if exists stream_tickets_update_ticket_writer on private.stream_tickets;
create policy stream_tickets_update_ticket_writer on private.stream_tickets
  for update to nech_ticket_writer
  using (true)
  with check (true);

drop policy if exists stream_tickets_delete_ticket_writer on private.stream_tickets;
create policy stream_tickets_delete_ticket_writer on private.stream_tickets
  for delete to nech_ticket_writer
  using (true);

drop policy if exists participants_select_ticket_writer on public.participants;
create policy participants_select_ticket_writer on public.participants
  for select to nech_ticket_writer
  using (true);

drop policy if exists conversation_members_select_ticket_writer on public.conversation_members;
create policy conversation_members_select_ticket_writer on public.conversation_members
  for select to nech_ticket_writer
  using (true);

revoke all on table private.stream_tickets from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;

grant select, insert, update, delete on table private.stream_tickets to nech_ticket_writer;
grant select on table public.participants to nech_ticket_writer;
grant select on table public.conversation_members to nech_ticket_writer;

drop trigger if exists messages_notify_realtime on public.messages;
create trigger messages_notify_realtime after insert or update of blocks, deleted_at on public.messages for each row execute function private.notify_realtime_row();

drop trigger if exists message_mentions_notify_realtime on public.message_mentions;
create trigger message_mentions_notify_realtime after insert or delete on public.message_mentions for each row execute function private.notify_realtime_row();

drop trigger if exists conversation_members_notify_realtime_membership on public.conversation_members;
create trigger conversation_members_notify_realtime_membership after insert or delete or update of revoked_at, role on public.conversation_members for each row execute function private.notify_realtime_row();

drop trigger if exists conversation_members_notify_realtime_read_cursor on public.conversation_members;
create trigger conversation_members_notify_realtime_read_cursor after update of last_read_sequence on public.conversation_members for each row execute function private.notify_realtime_row();

drop trigger if exists conversations_notify_realtime on public.conversations;
create trigger conversations_notify_realtime after delete or update of archived_at on public.conversations for each row execute function private.notify_realtime_row();

drop trigger if exists channels_notify_realtime on public.channels;
create trigger channels_notify_realtime after insert or delete or update of slug, name, purpose, instruction_version on public.channels for each row execute function private.notify_realtime_row();

drop trigger if exists channel_instruction_versions_notify_realtime on public.channel_instruction_versions;
create trigger channel_instruction_versions_notify_realtime after insert on public.channel_instruction_versions for each row execute function private.notify_realtime_row();

drop trigger if exists participants_notify_realtime on public.participants;
create trigger participants_notify_realtime after delete or update of revoked_at, role on public.participants for each row execute function private.notify_realtime_row();

drop trigger if exists connections_notify_realtime on public.connections;
create trigger connections_notify_realtime after delete or update of status, revoked_at on public.connections for each row execute function private.notify_realtime_row();

drop trigger if exists contacts_notify_realtime on public.contacts;
create trigger contacts_notify_realtime after delete or update of revoked_at, scopes on public.contacts for each row execute function private.notify_realtime_row();

drop trigger if exists credentials_notify_realtime on private.credentials;
create trigger credentials_notify_realtime after delete or update of revoked_at, expires_at, scopes on private.credentials for each row execute function private.notify_realtime_row();

drop trigger if exists participants_notify_realtime_truncate on public.participants;
create trigger participants_notify_realtime_truncate after truncate on public.participants for each statement execute function private.notify_realtime_truncate();

drop trigger if exists connections_notify_realtime_truncate on public.connections;
create trigger connections_notify_realtime_truncate after truncate on public.connections for each statement execute function private.notify_realtime_truncate();

drop trigger if exists contacts_notify_realtime_truncate on public.contacts;
create trigger contacts_notify_realtime_truncate after truncate on public.contacts for each statement execute function private.notify_realtime_truncate();

drop trigger if exists credentials_notify_realtime_truncate on private.credentials;
create trigger credentials_notify_realtime_truncate after truncate on private.credentials for each statement execute function private.notify_realtime_truncate();

drop trigger if exists conversation_members_notify_realtime_truncate on public.conversation_members;
create trigger conversation_members_notify_realtime_truncate after truncate on public.conversation_members for each statement execute function private.notify_realtime_truncate();
