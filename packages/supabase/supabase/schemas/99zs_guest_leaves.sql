set lock_timeout = '5s';

create or replace function private.record_knowledge_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_is_removal boolean;
  v_cause text;
  v_actor_id uuid;
begin
  if tg_table_name = 'knowledge_requests' then
    if tg_op = 'INSERT' then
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
        new.requester_participant_id,
        'knowledge.asked',
        'knowledge_request',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'recipient_participant_id', new.recipient_participant_id,
          'persistence_preference', new.persistence_preference
        )
      );
      return new;
    end if;

    if old.status is distinct from new.status and new.status = 'cancelled' then
      v_is_removal := private.compliance_op_active('redact', new.workspace_id);
      v_cause := case when v_is_removal then 'data_removed'
        else nullif(pg_catalog.current_setting('nech.question_end_cause', true), '') end;
      v_actor_id := case when v_cause is null then new.requester_participant_id else private.current_participant_id() end;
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
        case when v_actor_id is null then 'system_worker' else 'participant' end,
        v_actor_id,
        'knowledge.cancelled',
        'knowledge_request',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'from', old.status,
          'to', new.status
        ) || case when v_cause is null then '{}'::jsonb else pg_catalog.jsonb_build_object('cause', v_cause) end
      );
      return new;
    end if;

    if old.status is distinct from new.status and new.status = 'expired' then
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
        'system_worker',
        null,
        'knowledge.expired',
        'knowledge_request',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'from', old.status,
          'to', new.status,
          'trigger', new.expiry_trigger
        )
      );
      return new;
    end if;

    return new;
  end if;

  if tg_table_name = 'knowledge_responses' then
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
      new.responder_participant_id,
      'knowledge.answered:' || new.outcome,
      'knowledge_request',
      new.knowledge_request_id,
      pg_catalog.jsonb_build_object(
        'conversation_id', new.conversation_id,
        'response_id', new.id,
        'outcome', new.outcome,
        'source_count', pg_catalog.jsonb_array_length(new.sources)
      )
    );
    return new;
  end if;

  return new;
end;
$$;

create or replace function private.end_pending_answers_of_agent()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_claim text := pg_catalog.current_setting('nech.workspace_id', true);
  v_question_id uuid;
begin
  if (old.owner_participant_id is null or new.owner_participant_id is not distinct from old.owner_participant_id)
     and (old.revoked_at is not null or new.revoked_at is null) then
    return null;
  end if;
  perform pg_catalog.set_config('nech.workspace_id', new.workspace_id::text, true);
  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = pg_catalog.clock_timestamp()
   where pa.workspace_id = new.workspace_id
     and pa.agent_participant_id = new.id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting';
  for v_question_id in
    select kr.id
      from public.knowledge_requests kr
     where kr.workspace_id = new.workspace_id
       and kr.status = 'open'
       and kr.id in (
         select pa.knowledge_request_id
           from private.pending_answers pa
          where pa.workspace_id = new.workspace_id
            and pa.agent_participant_id = new.id
            and pa.status = 'waiting'
       )
     order by kr.id
     for no key update
  loop
    update private.pending_answers pa
       set status = 'ended',
           answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
           decided_at = pg_catalog.clock_timestamp()
     where pa.workspace_id = new.workspace_id
       and pa.knowledge_request_id = v_question_id
       and pa.status = 'waiting';
    begin
      update public.knowledge_requests kr
         set waiting_for_person_since = null, updated_at = pg_catalog.clock_timestamp()
       where kr.workspace_id = new.workspace_id
         and kr.id = v_question_id;
    exception when sqlstate 'NB402' then
      null;
    end;
  end loop;
  perform pg_catalog.set_config('nech.workspace_id', coalesce(v_workspace_claim, ''), true);
  return null;
end;
$$;

create or replace function private.lost_its_asker(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_text_hash text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  with mine as materialized (
    select private.side_of(p_agent_participant_id) as ids
  )
  select exists (
    select 1
      from mine
      join private.pending_answers pa
        on pa.workspace_id = private.current_workspace_id()
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = any(mine.ids)
       and pa.status in ('ended', 'waiting')
       and pa.replaced_by_message_id is null
       and (pa.answer_hash = p_text_hash or p_text_hash = any(pa.other_hashes))
      join public.knowledge_requests kr
        on kr.workspace_id = pa.workspace_id
       and kr.id = pa.knowledge_request_id
     cross join lateral (
       select case pa.status when 'ended' then pa.decided_at else kr.expires_at end as ended_at
     ) word
     where word.ended_at <= pg_catalog.clock_timestamp()
       and word.ended_at > pg_catalog.clock_timestamp() - interval '7 days'
       and private.side_in_chat(kr.requester_participant_id, kr.conversation_id) = '{}'::uuid[]
       and not exists (
         select 1 from private.pending_answers newer
          where newer.workspace_id = pa.workspace_id
            and newer.knowledge_request_id = pa.knowledge_request_id
            and newer.created_at > pa.created_at
            and newer.answer_hash <> p_text_hash
       )
       and not exists (
         select 1 from public.knowledge_responses r
          where r.workspace_id = pa.workspace_id
            and r.knowledge_request_id = pa.knowledge_request_id
            and r.outcome in ('answered', 'partial')
            and r.created_at < pg_catalog.transaction_timestamp()
       )
       and not exists (
         select 1 from private.pending_answers later
          where later.workspace_id = pa.workspace_id
            and later.conversation_id = pa.conversation_id
            and later.status in ('sent', 'changed')
            and later.decided_at > pa.created_at
            and private.is_decision_of(later, mine.ids)
            and private.did_words_go_out(later, p_text_hash)
       )
       and exists (
         select 1 from public.conversation_members reader
          where reader.workspace_id = pa.workspace_id
            and reader.conversation_id = pa.conversation_id
            and reader.revoked_at is null
            and not reader.participant_id = any(mine.ids)
            and private.side_in_chat(reader.participant_id, pa.conversation_id) <> '{}'::uuid[]
       )
  )
$$;

create or replace function private.was_replaced(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_text_hash text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.has_open_no(p_agent_participant_id, p_conversation_id, p_text_hash, null, 'changed')
    or private.lost_its_asker(p_agent_participant_id, p_conversation_id, p_text_hash)
$$;

create or replace function private.refuse_message_in_place_of_answer()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_message public.messages%rowtype;
  v_mentioned uuid[];
  v_scope text;
  v_files uuid[];
  v_content_hash text;
  v_hash text;
  v_waiting record;
  v_question record;
  v_outsider record;
begin
  if tg_level = 'STATEMENT' then
    v_mentioned := array(select added.mentioned_participant_id from added);
    if v_mentioned = '{}'::uuid[] or private.current_workspace_id() is null then
      return null;
    end if;
    select m.* into strict v_message
      from (select distinct added.workspace_id, added.message_id from added) place
      join public.messages m
        on m.workspace_id = place.workspace_id
       and m.id = place.message_id;
    v_scope := 'mention';
  else
    v_message := new;
    v_scope := case when tg_op = 'UPDATE' then 'edit' else 'new' end;
  end if;

  if v_message.kind = 'knowledge_response'
     or (v_message.kind = 'event' and private.current_principal_kind() is distinct from 'machine')
     or v_message.deleted_at is not null or not exists (
    select 1 from public.participants p
     where p.workspace_id = v_message.workspace_id
       and p.id = v_message.sender_participant_id
       and p.kind in ('agent', 'service')
  ) or (private.current_principal_kind() is distinct from 'machine' and exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = v_message.workspace_id
       and pa.message_id = v_message.id
       and pa.status in ('sent', 'changed')
  )) or private.is_share_notice(
    v_message.conversation_id, v_message.sender_participant_id, v_message.idempotency_key) then
    return new;
  end if;

  if v_message.kind <> 'message' and v_scope = 'mention' then
    return new;
  end if;

  v_files := array(
    select (b.value ->> 'versionId')::uuid
      from pg_catalog.jsonb_array_elements(v_message.blocks) as b
     where b.value ->> 'type' = 'artefact_ref'
  );
  v_content_hash := private.hash_message_content(v_message.blocks, v_files);
  if v_message.kind <> 'message' then
    foreach v_hash in array private.hashes_of(private.words_of_card(
      v_message.kind, v_message.blocks, v_message.request_id, v_message.handoff_id, v_message.approval_id)) loop
      if private.was_refused(v_message.sender_participant_id, v_message.conversation_id, v_hash, null)
         or private.has_open_no(v_message.sender_participant_id, v_message.conversation_id, v_hash, null, 'changed') then
        raise exception 'message_was_refused' using errcode = 'NB403';
      elsif exists (
        select 1 from private.find_waiting_words(v_message.sender_participant_id, v_message.conversation_id, v_hash)
      ) then
        raise exception 'message_waits_for_person:%:next::same_words', v_message.sender_participant_id using errcode = 'NB403';
      elsif private.lost_its_asker(v_message.sender_participant_id, v_message.conversation_id, v_hash) then
        raise exception 'message_waits_for_person:%:next::lost_asker', v_message.sender_participant_id using errcode = 'NB403';
      end if;
    end loop;
    return new;
  end if;

  if v_scope = 'edit' then
    v_mentioned := array(
      select mm.mentioned_participant_id
        from public.message_mentions mm
       where mm.workspace_id = v_message.workspace_id
         and mm.message_id = v_message.id
      union
      select pg_catalog.split_part(removed.pair, '/', 2)::uuid
        from pg_catalog.unnest(pg_catalog.string_to_array(
          pg_catalog.current_setting('nech.removed_mentions', true), ',')) as removed(pair)
       where pg_catalog.split_part(removed.pair, '/', 1) = v_message.id::text
    );
  end if;
  v_mentioned := coalesce(v_mentioned, '{}'::uuid[]);

  select * into v_question
    from private.find_open_question(
      v_message.sender_participant_id, v_message.conversation_id, v_message.thread_root_message_id,
      v_message.causation_id, v_mentioned);
  if found then
    raise exception 'answer_waits_for_person:%:%', v_question.question_id, v_question.state using errcode = 'NB403';
  end if;

  if private.was_refused(v_message.sender_participant_id, v_message.conversation_id, v_content_hash, null)
     and (private.text_of_message(v_message.blocks) <> '' or exists (
       select 1 from private.find_held_file(v_message.sender_participant_id, v_message.conversation_id, v_files))) then
    raise exception 'message_was_refused' using errcode = 'NB403';
  end if;

  select * into v_outsider
    from private.find_unpermitted_outsider(
      v_message.id, v_message.conversation_id, v_message.sender_participant_id, v_message.sequence,
      v_message.thread_root_message_id, v_message.causation_id, v_message.broadcast_to_channel,
      v_mentioned, v_scope);
  if found then
    raise exception 'message_waits_for_person:%:%:%', v_outsider.participant_id, v_outsider.reason,
      coalesce(v_outsider.message_id::text, '') using errcode = 'NB403';
  end if;

  if v_scope = 'mention' then
    return new;
  end if;
  select same.reply_to_participant_id, same.reply_reason, same.reply_to_message_id
    into v_waiting
    from private.find_waiting_words(
      v_message.sender_participant_id, v_message.conversation_id, v_content_hash) same;
  if not found and v_scope = 'new' and v_files <> '{}'::uuid[] then
    select file.reply_to_participant_id, file.reply_reason, file.reply_to_message_id
      into v_waiting
      from private.find_held_file(v_message.sender_participant_id, v_message.conversation_id, v_files) file;
  end if;
  if found then
    raise exception 'message_waits_for_person:%:next::same_words', v_message.sender_participant_id using errcode = 'NB403';
  end if;
  if private.text_of_message(v_message.blocks) <> ''
     and private.was_replaced(v_message.sender_participant_id, v_message.conversation_id, v_content_hash) then
    raise exception 'message_waits_for_person:%:next:%', v_message.sender_participant_id,
      case when v_scope = 'new' then ':same_words' end using errcode = 'NB403';
  end if;
  return new;
end;
$$;

create or replace function private.end_questions_of_guest(p_workspace_id uuid, p_participant_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
begin
  perform pg_catalog.set_config('nech.question_end_cause', 'access_ended', true);
  perform 1
    from public.knowledge_requests kr
   where kr.workspace_id = p_workspace_id
     and kr.status = 'open'
     and (kr.requester_participant_id = p_participant_id or kr.recipient_participant_id = p_participant_id)
   order by kr.id
     for no key update;
  v_now := pg_catalog.clock_timestamp();
  update public.knowledge_requests kr
     set status = ended.status, terminal_at = v_now, updated_at = v_now,
         expiry_trigger = case ended.status when 'expired' then 'lazy' end
    from (
      select asked.id, case
          when asked.expires_at <= v_now or private.early_reply_at(asked.id) is not null then 'expired'
          else 'cancelled' end as status
        from public.knowledge_requests asked
       where asked.workspace_id = p_workspace_id
         and asked.status = 'open'
         and (asked.requester_participant_id = p_participant_id or asked.recipient_participant_id = p_participant_id)
    ) ended
   where kr.workspace_id = p_workspace_id
     and kr.id = ended.id;
  perform pg_catalog.set_config('nech.question_end_cause', '', true);
end;
$$;

create or replace function private.lock_chats_of_guest(
  p_workspace_id uuid,
  p_participant_id uuid,
  p_conversation_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform 1
    from public.conversations c
   where c.workspace_id = p_workspace_id
     and (c.id = p_conversation_id or c.id in (
       select cm.conversation_id
         from public.conversation_members cm
        where cm.workspace_id = p_workspace_id
          and cm.participant_id = p_participant_id
          and cm.revoked_at is null))
   order by c.id
     for share;
end;
$$;

create or replace function private.end_access_of_contact(
  p_workspace_id uuid,
  p_contact_id uuid,
  p_participant_id uuid,
  p_actor_id uuid,
  p_reason text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_is_own_choice boolean := p_actor_id = p_participant_id;
begin
  update public.contacts ct
     set status = 'revoked', revoked_at = pg_catalog.clock_timestamp(), revoked_by_participant_id = p_actor_id,
         revoke_reason = nullif(pg_catalog.btrim(p_reason), ''), blocked_at = null, blocked_by_participant_id = null
   where ct.workspace_id = p_workspace_id
     and ct.id = p_contact_id;
  update private.credentials c
     set revoked_at = pg_catalog.clock_timestamp(), revoked_by_participant_id = p_actor_id,
         revoke_reason = case when v_is_own_choice then 'contact left' else 'contact revoked' end
   where c.workspace_id = p_workspace_id
     and c.contact_id = p_contact_id
     and c.revoked_at is null;
  perform 1
    from public.conversation_members cm
   where cm.workspace_id = p_workspace_id
     and cm.participant_id = p_participant_id
     and cm.revoked_at is null
   order by cm.conversation_id
     for update;
  update public.conversation_members cm
     set revoked_at = pg_catalog.clock_timestamp(),
         removal_reason = case when v_is_own_choice then 'voluntary_leave' else 'admin_removed' end
   where cm.workspace_id = p_workspace_id
     and cm.participant_id = p_participant_id
     and cm.revoked_at is null;
  perform private.end_questions_of_guest(p_workspace_id, p_participant_id);
  perform private.record_connect_audit(p_workspace_id, p_actor_id,
    case when v_is_own_choice then 'contact.left' else 'contact.revoked' end, 'contact', p_contact_id,
    case when v_is_own_choice then '{}'::jsonb else pg_catalog.jsonb_build_object('reason', p_reason) end);
end;
$$;

create or replace function private.revoke_contact_in_tx(p_contact_id uuid, p_reason text)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  ct public.contacts%rowtype;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  perform 1 from private.credentials c where c.workspace_id = w and c.contact_id = p_contact_id
    and c.revoked_at is null order by c.id for update;
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  if not (private.is_workspace_admin()
      or (ct.conversation_id is not null and private.can_manage_channel(w, ct.conversation_id))) then
    outcome := 'forbidden'; return next; return;
  end if;
  if ct.status = 'revoked' then outcome := 'already_revoked'; return next; return; end if;
  perform private.revoke_contact_webhooks_in_tx(w, ct.id);
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor, ct.participant_id) order by p.id for share;
  perform private.lock_chats_of_guest(w, ct.participant_id, ct.conversation_id);
  if ct.conversation_id is not null then
    perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = ct.conversation_id
      and cm.participant_id = actor for share;
  end if;
  if not (private.is_workspace_admin()
      or (ct.conversation_id is not null and private.can_manage_channel(w, ct.conversation_id))) then
    raise exception 'contact revoke authority changed' using errcode = '40001';
  end if;
  perform private.end_access_of_contact(w, ct.id, ct.participant_id, actor, p_reason);
  outcome := 'revoked';
  return next;
end $$;

create or replace function private.find_key_of_contact(p_token_hash text)
returns table (workspace_id uuid, contact_id uuid, participant_id uuid, is_live boolean)
language sql
volatile
security definer
set search_path = ''
as $$
  select c.workspace_id, c.contact_id, c.participant_id,
      exists (select 1 from private.lookup_credential(p_token_hash))
    from private.credentials c
   where c.token_hash = p_token_hash
     and c.principal_kind = 'external-contact'
$$;

create or replace function private.leave_as_contact_in_tx(p_token_hash text)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_key record;
  v_contact public.contacts%rowtype;
begin
  select * into v_key from private.find_key_of_contact(p_token_hash);
  if not found then
    return query select 'unknown'::text;
    return;
  end if;
  perform pg_catalog.set_config('nech.workspace_id', v_key.workspace_id::text, true);
  perform pg_catalog.set_config('nech.participant_id', v_key.participant_id::text, true);

  perform 1
    from private.credentials c
   where c.workspace_id = v_key.workspace_id
     and c.contact_id = v_key.contact_id
     and c.revoked_at is null
   order by c.id
     for update;
  select * into strict v_contact
    from public.contacts ct
   where ct.workspace_id = v_key.workspace_id
     and ct.id = v_key.contact_id
     for update;
  if not (select k.is_live from private.find_key_of_contact(p_token_hash) k) then
    return query select 'ended'::text;
    return;
  end if;
  if v_contact.status = 'blocked' then
    return query select 'blocked'::text;
    return;
  end if;

  perform private.revoke_contact_webhooks_in_tx(v_contact.workspace_id, v_contact.id);
  perform 1
    from public.participants p
   where p.workspace_id = v_contact.workspace_id
     and p.id = v_contact.participant_id
     for share;
  perform private.lock_chats_of_guest(v_contact.workspace_id, v_contact.participant_id, v_contact.conversation_id);
  perform private.end_access_of_contact(
    v_contact.workspace_id, v_contact.id, v_contact.participant_id, v_contact.participant_id, null);
  return query select 'left'::text;
end;
$$;

grant create on schema private to nech_auth_helper, nech_knowledge_writer, nech_connect_writer;
alter function private.find_key_of_contact(text) owner to nech_auth_helper;
alter function private.lost_its_asker(uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.end_questions_of_guest(uuid, uuid) owner to nech_knowledge_writer;
alter function private.lock_chats_of_guest(uuid, uuid, uuid) owner to nech_connect_writer;
alter function private.end_access_of_contact(uuid, uuid, uuid, uuid, text) owner to nech_connect_writer;
alter function private.leave_as_contact_in_tx(text) owner to nech_connect_writer;
revoke create on schema private from nech_auth_helper, nech_knowledge_writer, nech_connect_writer;

revoke all on function private.find_key_of_contact(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on function private.lost_its_asker(uuid, uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on function private.end_questions_of_guest(uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on function private.lock_chats_of_guest(uuid, uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on function private.end_access_of_contact(uuid, uuid, uuid, uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on function private.leave_as_contact_in_tx(text) from public, anon, authenticated, service_role, nech_worker_runtime, nech_tenant, nech_worker;

grant execute on function private.find_key_of_contact(text) to nech_connect_writer;
grant execute on function private.end_questions_of_guest(uuid, uuid) to nech_connect_writer;
grant execute on function private.leave_as_contact_in_tx(text) to nech_runtime;

reset lock_timeout;
