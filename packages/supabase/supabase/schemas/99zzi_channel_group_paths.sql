set lock_timeout = '5s';

alter table public.channels add column if not exists group_path text;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.channels'::regclass and conname = 'channels_group_path_check') then
    alter table public.channels add constraint channels_group_path_check check (
      group_path is null or (char_length(group_path) <= 64 and group_path collate "C" ~ '^[a-z0-9][a-z0-9-]{0,31}(/[a-z0-9][a-z0-9-]{0,31}){0,2}$')
    ) not valid;
  end if;
end $$;
create index if not exists channels_workspace_group_path_idx
  on public.channels (workspace_id, group_path text_pattern_ops) where group_path is not null;

create or replace function util.normalize_channel_group_path(p_input text)
returns text language sql immutable strict parallel safe set search_path = ''
as $$
  select case when char_length(path) <= 64 and path collate "C" ~ '^[a-z0-9][a-z0-9-]{0,31}(/[a-z0-9][a-z0-9-]{0,31}){0,2}$' then path end
  from (select btrim(p_input, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') as path) s
$$;

create or replace function util.normalize_channel_group_prefix(p_input text)
returns text language sql immutable strict parallel safe set search_path = ''
as $$
  select util.normalize_channel_group_path(regexp_replace(btrim(p_input, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'), '([a-z0-9-])/$', '\1'))
$$;

create or replace function util.channel_group_matches_prefix(p_group_path text, p_prefix text)
returns boolean language sql immutable parallel safe
as $$
  select p_group_path is not null and util.normalize_channel_group_prefix(p_prefix) is not null
    and (p_group_path = util.normalize_channel_group_prefix(p_prefix)
      or p_group_path like util.normalize_channel_group_prefix(p_prefix) || '/%')
$$;
revoke all on function util.normalize_channel_group_path(text), util.normalize_channel_group_prefix(text), util.channel_group_matches_prefix(text,text) from public, anon, authenticated, service_role;
grant execute on function util.normalize_channel_group_path(text) to nech_tenant;
grant execute on function util.normalize_channel_group_prefix(text) to nech_tenant;
grant execute on function util.channel_group_matches_prefix(text,text) to nech_tenant;

grant update (group_path) on table public.channels to nech_tenant;
create or replace function private.guard_channel_group_update()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user = 'nech_tenant' and private.can_manage_channel(old.workspace_id, old.conversation_id) is not true then
    raise exception 'unauthorized channel group update' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.guard_channel_group_update() from public, anon, authenticated, service_role;
drop trigger if exists channels_guard_group_update on public.channels;
create trigger channels_guard_group_update before update of group_path on public.channels
  for each row when ((old.group_path is distinct from new.group_path))
  execute function private.guard_channel_group_update();

create or replace function private.list_discoverable_public_channels_v2()
returns table (conversation_id uuid, slug text, name text, purpose text, is_member boolean, can_join boolean, group_path text)
language sql volatile security definer set search_path = ''
as $$
  select d.conversation_id, d.slug, d.name, d.purpose, d.is_member, d.can_join, ch.group_path
  from private.list_discoverable_public_channels() d
  join public.channels ch on ch.workspace_id = private.current_workspace_id()
    and ch.conversation_id = d.conversation_id
  order by d.slug, d.conversation_id
$$;
grant create on schema private to nech_auth_helper;
alter function private.list_discoverable_public_channels_v2() owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;
revoke all on function private.list_discoverable_public_channels_v2() from public, anon, authenticated, service_role;
grant execute on function private.list_discoverable_public_channels_v2() to nech_tenant;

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
  v_sequence bigint;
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
            'r', new.thread_root_message_id,
            's', new.sequence::text
          )
        );
      elsif new.blocks is distinct from old.blocks then
        v_payload := pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            't', 'message.updated',
            'w', new.workspace_id,
            'c', new.conversation_id,
            'm', new.id,
            'r', new.thread_root_message_id,
            's', new.sequence::text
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
      select m.thread_root_message_id, m.deleted_at, m.sequence
        into v_root_message_id, v_deleted_at, v_sequence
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
          'r', v_root_message_id,
          's', v_sequence::text
        )
      );
    elsif tg_op = 'DELETE' then
      select m.thread_root_message_id, m.deleted_at, m.sequence
        into v_root_message_id, v_deleted_at, v_sequence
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
          'r', v_root_message_id,
          's', v_sequence::text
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
        or old.group_path is distinct from new.group_path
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
    elsif tg_op = 'UPDATE' and (
      new.revoked_at is distinct from old.revoked_at
      or new.role is distinct from old.role
      or new.owner_participant_id is distinct from old.owner_participant_id
    ) then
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
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.scopes is distinct from old.scopes or new.status is distinct from old.status) then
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

drop trigger if exists channels_notify_realtime on public.channels;
create trigger channels_notify_realtime
  after insert or delete or update of slug, name, purpose, instruction_version, group_path on public.channels
  for each row execute function private.notify_realtime_row();

reset lock_timeout;
