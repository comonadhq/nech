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

reset lock_timeout;
