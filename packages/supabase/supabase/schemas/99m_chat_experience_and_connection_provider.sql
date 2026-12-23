set lock_timeout = '5s';

grant update (provider) on table public.connections to nech_connection_writer;

create or replace function private.record_connection_audit(
  p_workspace_id uuid,
  p_actor_participant_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event_type not in (
    'connection.created',
    'connection.destination_updated',
    'connection.provider_updated',
    'connection.revoked',
    'credential.issued',
    'credential.rotated',
    'credential.revoked',
    'connection_secret.set',
    'connection_secret.resealed',
    'connection_secret.revoked'
  ) then
    raise exception 'unsupported connection audit event type %', p_event_type;
  end if;

  insert into public.audit_events (
    workspace_id,
    actor_participant_id,
    event_type,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_workspace_id,
    p_actor_participant_id,
    p_event_type,
    p_entity_type,
    p_entity_id,
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

create or replace function private.update_connection_provider_in_tx(
  p_connection_id uuid,
  p_provider text
)
returns table (
  outcome text,
  connection_id uuid,
  provider text,
  destination_url text,
  updated_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
  v_updated public.connections%rowtype;
  v_trimmed_provider text;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_connection_id is null or p_provider is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  v_trimmed_provider := pg_catalog.lower(pg_catalog.btrim(p_provider));
  if v_trimmed_provider !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if v_caller.role = 'member' then
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::text, null::text, null::timestamptz;
      return;
    end if;
  end if;

  if not v_target_found
     or v_target.revoked_at is not null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.contact_id is not null then
    return query select 'contact_webhook_managed_by_contact'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.provider = v_trimmed_provider then
    return query select 'ok'::text, v_conn.id, v_conn.provider, v_conn.destination_url, v_conn.updated_at;
    return;
  end if;

  if (v_conn.provider in ('chatgpt', 'grok') or v_trimmed_provider in ('chatgpt', 'grok'))
     and exists (
       select 1
         from private.connection_secrets s
        where s.workspace_id = v_workspace_id
          and s.connection_id = v_conn.id
          and s.purpose = 'inbound_verify'
          and s.revoked_at is null
          and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
     ) then
    return query select 'provider_locked_by_inbound_secret'::text, null::uuid, null::text, null::text, null::timestamptz;
    return;
  end if;

  update public.connections c
     set provider = v_trimmed_provider
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
  returning * into v_updated;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.provider_updated',
    'connection',
    v_updated.id,
    pg_catalog.jsonb_build_object(
      'previousProvider', v_conn.provider,
      'provider', v_updated.provider
    )
  );

  return query select 'ok'::text, v_updated.id, v_updated.provider, v_updated.destination_url, v_updated.updated_at;
end;
$$;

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

create or replace function private.oversight_list_messages_in_tx(
  p_conversation_id uuid,
  p_before_sequence bigint default null,
  p_limit integer default 50
)
returns table (
  outcome text,
  access_scope text,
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
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_has_more boolean := false;
  v_next_before bigint := null;
  v_messages jsonb := '[]'::jsonb;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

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

    with matched as (
      select
        m.*,
        sp.display_name as sender_display_name,
        sp.handle as sender_handle,
        sp.kind as sender_kind,
        spc.provider as sender_primary_provider
        from public.messages m
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
        left join lateral (
          select c.provider
            from public.connections c
           where sp.kind in ('agent', 'service')
             and c.workspace_id = m.workspace_id
             and c.participant_id = m.sender_participant_id
             and c.status = 'active'
             and c.revoked_at is null
           order by c.created_at desc, c.id desc
           limit 1
        ) spc on true
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and (m.thread_root_message_id is null or m.broadcast_to_channel)
         and (p_before_sequence is null or m.sequence < p_before_sequence)
       order by m.sequence desc
       limit v_limit + 1
    ),
    numbered as (
      select m.*, pg_catalog.row_number() over (order by m.sequence desc) as rn
        from matched m
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      (select min(pr.sequence) from page_rows pr),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'status', case when pr.deleted_at is not null then 'deleted' when pr.redacted_at is not null then 'redacted' else 'live' end,
              'id', pr.id,
              'conversationId', pr.conversation_id,
              'senderParticipantId', pr.sender_participant_id,
              'senderDisplayName', pr.sender_display_name,
              'senderHandle', pr.sender_handle,
              'senderKind', pr.sender_kind,
              'senderPrimaryProvider', pr.sender_primary_provider,
              'senderHarness', case when pr.deleted_at is not null or pr.redacted_at is not null then null else pr.sender_harness end,
              'sequence', pr.sequence::text,
              'kind', case when pr.deleted_at is not null then 'message' else pr.kind end,
              'requestId', case when pr.deleted_at is not null then null else pr.request_id end,
              'handoffId', case when pr.deleted_at is not null then null else pr.handoff_id end,
              'knowledgeRequestId', case when pr.deleted_at is not null then null else pr.knowledge_request_id end,
              'correlationId', case when pr.deleted_at is not null then null else pr.correlation_id end,
              'causationId', case when pr.deleted_at is not null then null else pr.causation_id end,
              'postedAt', pr.posted_at,
              'threadRootMessageId', pr.thread_root_message_id,
              'broadcastToChannel', pr.broadcast_to_channel,
              'replyCount', coalesce((
                select count(*)::integer
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ), 0),
              'latestReplyAt', (
                select max(rm.posted_at)
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ),
              'latestReply', (
                select pg_catalog.jsonb_build_object(
                  'messageId', rm.id,
                  'senderParticipantId', rm.sender_participant_id,
                  'senderDisplayName', rp.display_name,
                  'senderHandle', rp.handle,
                  'senderKind', rp.kind,
                  'senderPrimaryProvider', case when rp.kind in ('agent', 'service') then rspc.provider else null end,
                  'senderHarness', case when rm.deleted_at is not null or rm.redacted_at is not null then null else rm.sender_harness end,
                  'snippet', pg_catalog.left(
                    pg_catalog.btrim(
                      pg_catalog.regexp_replace(util.extract_message_blocks_text(rm.blocks), '\s+', ' ', 'g')
                    ),
                    160
                  ),
                  'rawText', pg_catalog.left(
                    coalesce(
                      (
                        select pg_catalog.string_agg(elem->>'text', E'\n\n' order by ord)
                          from pg_catalog.jsonb_array_elements(
                            case
                              when rm.blocks is not null and pg_catalog.jsonb_typeof(rm.blocks) = 'array' then rm.blocks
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
                  'redacted', rm.redacted_at is not null,
                  'mentions', coalesce(
                    (
                      select pg_catalog.jsonb_agg(
                        pg_catalog.jsonb_build_object(
                          'participantId', rmm.mentioned_participant_id,
                          'handle', rmp.handle,
                          'displayName', rmp.display_name
                        )
                        order by rmm.mentioned_participant_id asc
                      )
                      from public.message_mentions rmm
                      join public.participants rmp
                        on rmp.workspace_id = rmm.workspace_id
                       and rmp.id = rmm.mentioned_participant_id
                      where rmm.workspace_id = rm.workspace_id
                        and rmm.conversation_id = rm.conversation_id
                        and rmm.message_id = rm.id
                    ),
                    '[]'::jsonb
                  ),
                  'postedAt', rm.posted_at
                )
                from public.messages rm
                join public.participants rp
                  on rp.workspace_id = rm.workspace_id
                 and rp.id = rm.sender_participant_id
                left join lateral (
                  select c.provider
                    from public.connections c
                   where rp.kind in ('agent', 'service')
                     and c.workspace_id = rm.workspace_id
                     and c.participant_id = rm.sender_participant_id
                     and c.status = 'active'
                     and c.revoked_at is null
                   order by c.created_at desc, c.id desc
                   limit 1
                ) rspc on true
                where rm.workspace_id = pr.workspace_id
                  and rm.conversation_id = pr.conversation_id
                  and rm.thread_root_message_id = pr.id
                  and rm.deleted_at is null
                order by rm.sequence desc
                limit 1
              ),
              'revisionCount', pr.revision_count,
              'editedAt', pr.edited_at,
              'deletedAt', pr.deleted_at,
              'blocks', case when pr.deleted_at is not null then '[]'::jsonb else pr.blocks end,
              'mentions', case
                when pr.deleted_at is not null then '[]'::jsonb
                else coalesce(
                  (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'participantId', mm.mentioned_participant_id,
                        'handle', mp.handle,
                        'displayName', mp.display_name,
                        'source', mm.source
                      )
                      order by mm.mentioned_participant_id asc
                    )
                    from public.message_mentions mm
                    join public.participants mp
                      on mp.workspace_id = mm.workspace_id
                     and mp.id = mm.mentioned_participant_id
                    where mm.workspace_id = pr.workspace_id
                      and mm.conversation_id = pr.conversation_id
                      and mm.message_id = pr.id
                  ),
                  '[]'::jsonb
                )
              end
            )
            order by pr.sequence asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      )
      into v_has_more, v_next_before, v_messages;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'messages', v_messages,
    'hasMore', v_has_more,
    'nextBeforeSequence', case when v_has_more and v_next_before is not null then v_next_before::text else null end
  );
end;
$$;

grant create on schema private to nech_audit_writer, nech_connection_writer, nech_oversight_reader;

alter function private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;
alter function private.update_connection_provider_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.oversight_list_conversations_in_tx(text, uuid, boolean, timestamptz, uuid, integer) owner to nech_oversight_reader;
alter function private.oversight_get_conversation_in_tx(uuid) owner to nech_oversight_reader;
alter function private.oversight_list_messages_in_tx(uuid, bigint, integer) owner to nech_oversight_reader;

revoke create on schema private from nech_audit_writer, nech_connection_writer, nech_oversight_reader;

revoke all on function private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb) to nech_connection_writer;

revoke all on function private.update_connection_provider_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.update_connection_provider_in_tx(uuid, text) to nech_tenant;

revoke all on function private.oversight_list_conversations_in_tx(text, uuid, boolean, timestamptz, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
grant execute on function private.oversight_list_conversations_in_tx(text, uuid, boolean, timestamptz, uuid, integer) to nech_tenant;

revoke all on function private.oversight_get_conversation_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
grant execute on function private.oversight_get_conversation_in_tx(uuid) to nech_tenant;

revoke all on function private.oversight_list_messages_in_tx(uuid, bigint, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
grant execute on function private.oversight_list_messages_in_tx(uuid, bigint, integer) to nech_tenant;

reset lock_timeout;
