import type { TransactionSql } from "postgres";

export const WRONG_VERSIONS = [
  {
    name: "a reply to a message of the side does not count",
    foundFrom: 19,
    in: "people_reached",
    right: "and said.id = p_causation_id\n  union all",
    wrong: "and false\n  union all",
  },
  {
    name: "a thread that the side started does not count",
    foundFrom: 16,
    in: "people_reached",
    right: "and said.id = p_thread_root_message_id",
    wrong: "and false",
  },
  {
    name: "only the asked AI must ask, elsewhere in the chat",
    foundFrom: 19,
    in: "questions_that_hold",
    right: "and kr.recipient_participant_id = any(mine.ai_ids)",
    wrong: "and kr.recipient_participant_id = p_agent_participant_id",
  },
  {
    name: "only the asked AI must ask, below the question",
    foundFrom: 99,
    in: "find_outsiders_of_message",
    right: "and kr.recipient_participant_id = any(v_mine)",
    wrong: "and kr.recipient_participant_id = p_agent_participant_id",
  },
  {
    name: "the side of the asker is only the asker",
    foundFrom: 244,
    in: "questions_that_hold",
    right: "else private.side_in_chat(one.id, p_conversation_id) end as side",
    wrong: "else array[one.id] end as side",
  },
  {
    name: "an asker who is away does not count",
    foundFrom: 244,
    in: "questions_that_hold",
    right: "and a.side <> '{}'::uuid[]",
    wrong: `and exists (select 1 from public.conversation_members cm
      where cm.workspace_id = private.current_workspace_id() and cm.conversation_id = p_conversation_id
        and cm.participant_id = r.asker_id and cm.revoked_at is null)`,
  },
  {
    name: "a no does not count",
    foundFrom: 1406,
    in: "questions_that_hold",
    right: "or last_word.no_at > coalesce(last_word.yes_at, '-infinity')",
    wrong: "",
  },
  {
    name: "no yes ends the hold",
    foundFrom: 301,
    in: "questions_that_hold",
    right: "and last_word.yes_at is null and last_word.no_at is null",
    wrong: "",
  },
  {
    name: "an early reply ends the hold",
    foundFrom: 316,
    in: "questions_that_hold",
    right:
      "or ((q.is_open or not q.is_own) and last_word.yes_at is null and last_word.no_at is null)",
    wrong:
      "or ((q.is_open or not q.is_own) and last_word.yes_at is null and last_word.no_at is null and q.replied_at is null)",
  },
  {
    name: "a question holds for one hour after its end",
    foundFrom: 107,
    in: "questions_that_hold",
    right:
      "and least(kr.terminal_at, kr.expires_at) > pg_catalog.clock_timestamp() - interval '7 days'",
    wrong:
      "and least(kr.terminal_at, kr.expires_at) > pg_catalog.clock_timestamp() - interval '1 hour'",
  },
  {
    name: "a no to the same words counts for one hour",
    foundFrom: 39,
    in: "has_open_no",
    right:
      "and pa.decided_at > pg_catalog.clock_timestamp() - interval '7 days'",
    wrong:
      "and pa.decided_at > pg_catalog.clock_timestamp() - interval '1 hour'",
  },
  {
    name: "each old text counts as refused",
    foundFrom: 40,
    in: "has_open_no",
    right: "and pa.status = p_status",
    wrong: "and pa.status <> 'waiting'",
  },
  {
    name: "a structured answer may have refused words",
    foundFrom: 944,
    in: "has_refused_words",
    right: "select private.current_principal_kind() = 'machine' and exists (",
    wrong: "select false and exists (",
  },
  {
    name: "an AI that is removed is no part of its side",
    foundFrom: 99,
    in: "side_of",
    right: "on other.workspace_id = me.workspace_id",
    wrong:
      "on other.workspace_id = me.workspace_id and other.revoked_at is null",
  },
  {
    name: "a held file counts only when it stands alone",
    foundFrom: 100,
    in: "find_held_file",
    right: "where file.id = any(h.artefact_version_ids)",
    wrong: "where false",
  },
  {
    name: "waiting words may go out as the answer to a different question",
    foundFrom: 507,
    in: "answer_or_replace_in_tx",
    right: "when pg_catalog.count(*) > 0 or",
    wrong: "when",
  },
  {
    name: "a yes to a different text ends the hold of an open question",
    foundFrom: 19,
    in: "questions_that_hold",
    right: "case when q.held_yes_at >= q.ended_at then q.held_yes_at end",
    wrong: "q.held_yes_at",
  },
  {
    name: "an answer to an own AI hides the message of the other side",
    foundFrom: 44,
    in: "people_reached",
    right: "or said.kind = 'message')\n",
    wrong: "or said.kind in ('message', 'knowledge_response'))\n",
  },
  {
    name: "an answer beside a reply stays when its guest leaves",
    ways: "guests",
    foundFrom: 216,
    in: "end_questions_of_guest",
    right: "and asked.status = 'open'",
    wrong:
      "and asked.status = 'open' and private.early_reply_at(asked.id) is null",
  },
  {
    name: "words are free before the next look of the worker",
    ways: "guests",
    foundFrom: 22,
    in: "lost_its_asker",
    right: "and pa.status in ('ended', 'waiting')",
    wrong: "and pa.status = 'ended'",
  },
  {
    name: "words are free when their asker is gone",
    ways: "guests",
    foundFrom: 19,
    in: "was_replaced",
    right:
      "or private.lost_its_asker(p_agent_participant_id, p_conversation_id, p_text_hash)",
    wrong: "",
  },
  {
    name: "an answer frees its own words",
    ways: "guests",
    foundFrom: 129,
    in: "lost_its_asker",
    right: "and r.created_at < pg_catalog.transaction_timestamp()",
    wrong: "",
  },
  {
    name: "a yes does not free the words of an asker who is gone",
    ways: "guests",
    foundFrom: 28,
    in: "lost_its_asker",
    right: "and later.status in ('sent', 'changed')",
    wrong: "and false",
  },
  {
    name: "a message whose guest is gone does not wait",
    ways: "guests",
    foundFrom: 31,
    in: "lost_its_asker",
    right: "coalesce(kr.requester_participant_id, pa.reply_to_participant_id)",
    wrong: "kr.requester_participant_id",
  },
  {
    name: "a message whose time is over does not wait",
    ways: "guests",
    foundFrom: 31,
    in: "lost_its_asker",
    right: "coalesce(kr.expires_at, pa.expires_at)",
    wrong: "kr.expires_at",
  },
  {
    name: "words that the AI took back still wait",
    ways: "guests",
    foundFrom: 79,
    in: "lost_its_asker",
    right: "and newer.answer_hash <> p_text_hash",
    wrong: "and false",
  },
] as const;

export async function breakRule(
  tx: TransactionSql,
  version: (typeof WRONG_VERSIONS)[number],
) {
  const [row] = await tx<{ readonly definition: string }[]>`
    select pg_get_functiondef(p.oid) as definition from pg_proc p
     where p.pronamespace = 'private'::regnamespace and p.proname = ${version.in}`;
  const parts = row?.definition.split(version.right) ?? [];
  if (parts.length !== 2)
    throw new Error(
      `the right words of "${version.name}" are not there one time`,
    );
  await tx.unsafe(parts.join(version.wrong));
}
