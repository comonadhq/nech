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

create or replace function private.oversight_list_conversations_in_tx(
  p_kind text default null,
  p_agent_participant_id uuid default null,
  p_include_member boolean default false,
  p_cursor_activity_at timestamptz default null,
  p_cursor_id uuid default null,
  p_limit integer default 50
)
returns table (
  outcome text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_include_member boolean := coalesce(p_include_member, false);
  v_rows jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_cursor jsonb := null;
  v_count integer := 0;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::jsonb;
    return;
  end if;

  if p_kind is not null and p_kind not in ('public_channel', 'private_channel', 'dm', 'group_dm') then
    return query select 'invalid_input'::text, null::jsonb;
    return;
  end if;

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if p_agent_participant_id is not null and not exists (
      select 1
        from public.participants a
       where a.workspace_id = v_workspace_id
         and a.id = p_agent_participant_id
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    with owned_agents as (
      select p.id
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.kind in ('agent', 'service')
         and p.owner_participant_id = v_viewer_id
         and p.revoked_at is null
         and (p_agent_participant_id is null or p.id = p_agent_participant_id)
    ),
    candidate_conversations as (
      select
        c.id,
        c.workspace_id,
        c.kind,
        ch.slug,
        ch.name,
        ch.purpose,
        ch.group_path,
        c.archived_at,
        c.last_sequence,
        c.created_at,
        c.updated_at,
        lm.id as latest_message_id,
        lm.sender_participant_id as latest_sender_id,
        lp.display_name as latest_sender_display_name,
        lp.handle as latest_sender_handle,
        lm.sequence as latest_sequence,
        lm.blocks as latest_blocks,
        lm.redacted_at as latest_redacted_at,
        lm.posted_at as last_message_at,
        coalesce(lm.posted_at, c.created_at) as activity_at,
        exists (
          select 1
            from public.conversation_members vm
           where vm.workspace_id = v_workspace_id
             and vm.conversation_id = c.id
             and vm.participant_id = v_viewer_id
             and vm.revoked_at is null
        ) as viewer_is_member,
        coalesce(
          (
            select pg_catalog.array_agg(cm.participant_id order by cm.participant_id asc)
              from public.conversation_members cm
              join owned_agents oa on oa.id = cm.participant_id
             where cm.workspace_id = v_workspace_id
               and cm.conversation_id = c.id
               and cm.revoked_at is null
          ),
          '{}'::uuid[]
        ) as owned_agent_ids
      from public.conversations c
      left join public.channels ch
        on ch.workspace_id = c.workspace_id
       and ch.conversation_id = c.id
      left join lateral (
        select m.id, m.sender_participant_id, m.sequence, m.blocks, m.redacted_at, m.posted_at
          from public.messages m
         where m.workspace_id = c.workspace_id
           and m.conversation_id = c.id
           and m.deleted_at is null
         order by m.sequence desc
         limit 1
      ) lm on true
      left join public.participants lp
        on lp.workspace_id = c.workspace_id
       and lp.id = lm.sender_participant_id
      where c.workspace_id = v_workspace_id
        and (p_kind is null or c.kind = p_kind)
        and exists (
          select 1
            from public.conversation_members cm
            join owned_agents oa on oa.id = cm.participant_id
           where cm.workspace_id = v_workspace_id
             and cm.conversation_id = c.id
             and cm.revoked_at is null
        )
    ),
    filtered as (
      select cc.*
        from candidate_conversations cc
       where (v_include_member or not cc.viewer_is_member)
         and (
           p_cursor_activity_at is null
           or p_cursor_id is null
           or cc.activity_at < p_cursor_activity_at
           or (cc.activity_at = p_cursor_activity_at and cc.id > p_cursor_id)
         )
       order by cc.activity_at desc, cc.id asc
       limit v_limit + 1
    ),
    numbered as (
      select f.*, pg_catalog.row_number() over (order by f.activity_at desc, f.id asc) as rn
        from filtered f
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'conversationId', pr.id,
              'workspaceId', pr.workspace_id,
              'kind', pr.kind,
              'slug', pr.slug,
              'name', pr.name,
              'purpose', pr.purpose,
              'groupPath', pr.group_path,
              'archivedAt', pr.archived_at,
              'lastSequence', pr.last_sequence::text,
              'lastMessageAt', pr.last_message_at,
              'createdAt', pr.created_at,
              'updatedAt', pr.updated_at,
              'accessScope', case when pr.viewer_is_member then 'member' else 'agent_owner' end,
              'ownedAgentParticipantIds', pg_catalog.to_jsonb(pr.owned_agent_ids),
              'members', coalesce(
                (
                  select pg_catalog.jsonb_agg(
                    pg_catalog.jsonb_build_object(
                      'participantId', mp.id,
                      'handle', mp.handle,
                      'displayName', mp.display_name,
                      'kind', mp.kind,
                      'workspaceRole', mp.role,
                      'conversationRole', mcm.role,
                      'ownerParticipantId', mp.owner_participant_id,
                      'active', mp.revoked_at is null
                    )
                    order by mp.handle asc, mp.id asc
                  )
                  from public.conversation_members mcm
                  join public.participants mp
                    on mp.workspace_id = mcm.workspace_id
                   and mp.id = mcm.participant_id
                  where mcm.workspace_id = pr.workspace_id
                    and mcm.conversation_id = pr.id
                    and mcm.revoked_at is null
                ),
                '[]'::jsonb
              ),
              'latestMessagePreview', case
                when pr.latest_message_id is null then null
                else pg_catalog.jsonb_build_object(
                  'messageId', pr.latest_message_id,
                  'senderParticipantId', pr.latest_sender_id,
                  'senderDisplayName', coalesce(pr.latest_sender_display_name, 'Participant'),
                  'senderHandle', pr.latest_sender_handle,
                  'sequence', pr.latest_sequence::text,
                  'snippet', pg_catalog.left(pg_catalog.btrim(util.extract_message_blocks_text(pr.latest_blocks)), 200),
                  'rawText', pg_catalog.left(
                    coalesce(
                      (
                        select pg_catalog.string_agg(elem->>'text', E'\n\n' order by ord)
                          from pg_catalog.jsonb_array_elements(
                            case
                              when pr.latest_blocks is not null and pg_catalog.jsonb_typeof(pr.latest_blocks) = 'array' then pr.latest_blocks
                              else '[]'::jsonb
                            end
                          ) with ordinality as items(elem, ord)
                         where pg_catalog.jsonb_typeof(elem) = 'object'
                           and elem->>'type' = 'text'
                           and pg_catalog.jsonb_typeof(elem->'text') = 'string'
                           and pg_catalog.btrim(elem->>'text') <> ''
                      ),
                      ''
                    ),
                    1024
                  ),
                  'redacted', pr.latest_redacted_at is not null,
                  'mentions', coalesce(
                    (
                      select pg_catalog.jsonb_agg(
                        pg_catalog.jsonb_build_object(
                          'participantId', lmm.mentioned_participant_id,
                          'handle', lmp.handle,
                          'displayName', lmp.display_name
                        )
                        order by lmm.mentioned_participant_id asc
                      )
                      from public.message_mentions lmm
                      join public.participants lmp
                        on lmp.workspace_id = lmm.workspace_id
                       and lmp.id = lmm.mentioned_participant_id
                      where lmm.workspace_id = pr.workspace_id
                        and lmm.conversation_id = pr.id
                        and lmm.message_id = pr.latest_message_id
                    ),
                    '[]'::jsonb
                  ),
                  'postedAt', pr.last_message_at
                )
              end
            )
            order by pr.rn asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      ),
      (
        select pg_catalog.jsonb_build_object(
          'activityAt', pr.activity_at,
          'id', pr.id
        )
        from page_rows pr
        order by pr.rn desc
        limit 1
      ),
      (select count(*)::integer from page_rows)
      into v_has_more, v_rows, v_next_cursor, v_count;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, pg_catalog.jsonb_build_object(
    'conversations', v_rows,
    'hasMore', v_has_more,
    'nextCursor', case when v_has_more then v_next_cursor else null end
  );
end;
$$;

create or replace function private.oversight_get_conversation_in_tx(
  p_conversation_id uuid
)
returns table (
  outcome text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_owned_agent_ids uuid[] := '{}'::uuid[];
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_conv jsonb;
  v_instructions jsonb := null;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'conversation_unavailable'::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    select coalesce(pg_catalog.array_agg(cm.participant_id order by cm.participant_id asc), '{}'::uuid[])
      into v_owned_agent_ids
      from public.conversation_members cm
      join public.participants a
        on a.workspace_id = cm.workspace_id
       and a.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.revoked_at is null
       and a.kind in ('agent', 'service')
       and a.owner_participant_id = v_viewer_id
       and a.revoked_at is null;

    if not v_is_member and pg_catalog.cardinality(v_owned_agent_ids) = 0 then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    select pg_catalog.jsonb_build_object(
      'conversationId', c.id,
      'workspaceId', c.workspace_id,
      'kind', c.kind,
      'slug', ch.slug,
      'name', ch.name,
      'purpose', ch.purpose,
      'groupPath', ch.group_path,
      'archivedAt', c.archived_at,
      'lastSequence', c.last_sequence::text,
      'lastMessageAt', lm.posted_at,
      'createdAt', c.created_at,
      'updatedAt', c.updated_at,
      'accessScope', v_access_scope,
      'ownedAgentParticipantIds', pg_catalog.to_jsonb(v_owned_agent_ids),
      'members', coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'participantId', mp.id,
              'handle', mp.handle,
              'displayName', mp.display_name,
              'kind', mp.kind,
              'workspaceRole', mp.role,
              'conversationRole', mcm.role,
              'ownerParticipantId', mp.owner_participant_id,
              'active', mp.revoked_at is null
            )
            order by mp.handle asc, mp.id asc
          )
          from public.conversation_members mcm
          join public.participants mp
            on mp.workspace_id = mcm.workspace_id
           and mp.id = mcm.participant_id
          where mcm.workspace_id = c.workspace_id
            and mcm.conversation_id = c.id
            and mcm.revoked_at is null
        ),
        '[]'::jsonb
      ),
      'latestMessagePreview', case
        when lm.id is null then null
        else pg_catalog.jsonb_build_object(
          'messageId', lm.id,
          'senderParticipantId', lm.sender_participant_id,
          'senderDisplayName', coalesce(lp.display_name, 'Participant'),
          'senderHandle', lp.handle,
          'sequence', lm.sequence::text,
          'snippet', pg_catalog.left(pg_catalog.btrim(util.extract_message_blocks_text(lm.blocks)), 200),
          'rawText', pg_catalog.left(
            coalesce(
              (
                select pg_catalog.string_agg(elem->>'text', E'\n\n' order by ord)
                  from pg_catalog.jsonb_array_elements(
                    case
                      when lm.blocks is not null and pg_catalog.jsonb_typeof(lm.blocks) = 'array' then lm.blocks
                      else '[]'::jsonb
                    end
                  ) with ordinality as items(elem, ord)
                 where pg_catalog.jsonb_typeof(elem) = 'object'
                   and elem->>'type' = 'text'
                   and pg_catalog.jsonb_typeof(elem->'text') = 'string'
                   and pg_catalog.btrim(elem->>'text') <> ''
              ),
              ''
            ),
            1024
          ),
          'redacted', lm.redacted_at is not null,
          'mentions', coalesce(
            (
              select pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                  'participantId', lmm.mentioned_participant_id,
                  'handle', lmp.handle,
                  'displayName', lmp.display_name
                )
                order by lmm.mentioned_participant_id asc
              )
              from public.message_mentions lmm
              join public.participants lmp
                on lmp.workspace_id = lmm.workspace_id
               and lmp.id = lmm.mentioned_participant_id
              where lmm.workspace_id = c.workspace_id
                and lmm.conversation_id = c.id
                and lmm.message_id = lm.id
            ),
            '[]'::jsonb
          ),
          'postedAt', lm.posted_at
        )
      end
    )
    into v_conv
    from public.conversations c
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
    left join lateral (
      select m.id, m.sender_participant_id, m.sequence, m.blocks, m.redacted_at, m.posted_at
        from public.messages m
       where m.workspace_id = c.workspace_id
         and m.conversation_id = c.id
         and m.deleted_at is null
       order by m.sequence desc
       limit 1
    ) lm on true
    left join public.participants lp
      on lp.workspace_id = c.workspace_id
     and lp.id = lm.sender_participant_id
    where c.workspace_id = v_workspace_id
      and c.id = p_conversation_id;

    if v_conv is null then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    if (v_conv ->> 'kind') in ('public_channel', 'private_channel') then
      select pg_catalog.jsonb_build_object(
        'conversationId', p_conversation_id,
        'latest', (
          select pg_catalog.jsonb_build_object(
            'id', iv.id,
            'conversationId', iv.conversation_id,
            'version', iv.version,
            'body', iv.body,
            'authorParticipantId', iv.author_participant_id,
            'authorDisplayName', coalesce(ap.display_name, 'Participant'),
            'createdAt', iv.created_at
          )
          from public.channel_instruction_versions iv
          left join public.participants ap
            on ap.workspace_id = iv.workspace_id
           and ap.id = iv.author_participant_id
          where iv.workspace_id = v_workspace_id
            and iv.conversation_id = p_conversation_id
          order by iv.version desc
          limit 1
        ),
        'versions', coalesce(
          (
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', iv.id,
                'conversationId', iv.conversation_id,
                'version', iv.version,
                'body', iv.body,
                'authorParticipantId', iv.author_participant_id,
                'authorDisplayName', coalesce(ap.display_name, 'Participant'),
                'createdAt', iv.created_at
              )
              order by iv.version desc
            )
            from public.channel_instruction_versions iv
            left join public.participants ap
              on ap.workspace_id = iv.workspace_id
             and ap.id = iv.author_participant_id
            where iv.workspace_id = v_workspace_id
              and iv.conversation_id = p_conversation_id
          ),
          '[]'::jsonb
        )
      )
      into v_instructions
      from public.channels ch
      where ch.workspace_id = v_workspace_id
        and ch.conversation_id = p_conversation_id;
    end if;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, pg_catalog.jsonb_build_object(
    'conversation', v_conv,
    'instructions', v_instructions
  );
end;
$$;

reset lock_timeout;
