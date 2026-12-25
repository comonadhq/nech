import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
} from "@nech/auth";
import {
  WAITING_SIDE_BY_STATUS,
  WAITING_STATUSES,
  type WaitingKind,
  type WaitingSide,
  type WaitingStatus,
} from "@nech/contracts";
import { sql, type SQL } from "drizzle-orm";
import {
  corrupt,
  listAgentReportFactsInTx,
  loadHomePlacesInTx,
  type AgentReportAiRecord,
  type AgentReportConversationRecord,
  type AgentReportFactsPage,
  type HomePlaces,
  type StorageResult,
} from "./agent-reports";
import { toPgUuidArrayLiteral, type MessageQueryFailure } from "./messaging";
import {
  isRecord,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export const MAX_WAITING_ITEMS_PER_KIND = 500;
const MAX_TITLE_CHARACTERS = 300;
const MAX_TALK_CHARACTERS = 2_000;
const QUESTION_WITHOUT_TEXT = "request_clarification";

export interface WaitingPartyRecord extends Omit<AgentReportAiRecord, "kind"> {
  readonly kind: AgentReportAiRecord["kind"] | "human";
}

export interface WaitingItemFactsRecord {
  readonly itemId: string;
  readonly kind: WaitingKind;
  readonly status: WaitingStatus;
  readonly turn: WaitingSide | null;
  readonly title: string;
  readonly conversation: AgentReportConversationRecord;
  readonly originMessageId: MessageId | null;
  readonly asker: WaitingPartyRecord;
  readonly asked: WaitingPartyRecord;
  readonly waitsSince: Date;
  readonly closesAt: Date | null;
  readonly isPeerGone: boolean;
  readonly question: string | null;
  readonly answer: string | null;
}

export interface WaitingItemFactsPage {
  readonly facts: readonly WaitingItemFactsRecord[];
  readonly hasMoreItems: boolean;
}

interface ItemColumns {
  readonly status: SQL;
  readonly asker: SQL;
  readonly asked: SQL;
}

function mayWaitForViewer(
  kind: WaitingKind,
  { status, asker, asked }: ItemColumns,
  viewer: ParticipantId,
): SQL {
  const me = sql`${viewer}::uuid`;
  const conditions = Object.entries(WAITING_SIDE_BY_STATUS[kind]).map(
    ([name, side]) => {
      const inStatus = sql`${status} = ${name}`;
      switch (side) {
        case "asker":
          return sql`(${inStatus} and ${asker} = ${me})`;
        case "asked":
          return sql`(${inStatus} and ${asked} = ${me})`;
        case "turn":
          return sql`(${inStatus} and (${asker} = ${me} or ${asked} = ${me}))`;
      }
    },
  );
  return sql`(${sql.join(conditions, sql` or `)})`;
}

const NEWEST_FIRST = sql`order by waits_since desc, id limit ${MAX_WAITING_ITEMS_PER_KIND + 1}`;

const repliesOfRequester = sql`m.sequence, m.posted_at, m.blocks
            from public.messages m
            where m.workspace_id = a.workspace_id and m.conversation_id = a.conversation_id
              and m.sequence > talk.asked_at
              and (m.sender_participant_id = a.requester_participant_id) is true
              and m.kind = 'message' and m.deleted_at is null`;

function selectApprovals({
  workspaceId,
  participantId,
}: ParticipantPrincipal): SQL {
  const columns = {
    status: sql`a.status`,
    asker: sql`a.requester_participant_id`,
    asked: sql`a.required_approver_participant_id`,
  };
  return sql`select 'approval' as kind, a.id, a.conversation_id, a.status,
      case when a.status <> 'clarification_requested' then null
        when answer.posted_at is null then 'asker' else 'asked' end as turn,
      ${columns.asker} as asker_id, ${columns.asked} as asked_id, a.action as title,
      coalesce(answer.posted_at, a.decided_at, a.created_at) as waits_since, a.expires_at as closes_at,
      answer.origin_message_id, answer.question_blocks, answer.answer_blocks
    from public.approvals a
    left join lateral (
      select talk.origin_message_id, talk.question_blocks, reply.posted_at, reply.blocks as answer_blocks
      from (
        select max(said.sequence) as asked_at,
          (array_agg(said.id order by said.sequence))[1] as origin_message_id,
          (array_agg(said.id order by said.sequence desc))[1] as question_message_id,
          (array_agg(said.blocks order by said.sequence desc)
            filter (where said.kind = 'approval_response'))[1] as question_blocks
        from public.messages said
        where said.workspace_id = a.workspace_id and said.correlation_id = a.id
          and said.kind in ('approval_request', 'approval_response')
      ) talk
      left join lateral (
        select found.posted_at, found.blocks from (
          (select ${repliesOfRequester}
            and m.thread_root_message_id = any(array[talk.origin_message_id, talk.question_message_id])
            order by m.sequence desc limit 1)
          union all
          (select ${repliesOfRequester}
            and (m.causation_id = talk.origin_message_id or m.causation_id = talk.question_message_id)
            order by m.sequence desc limit 1)
        ) found order by found.sequence desc limit 1
      ) reply on true
      where a.status = 'clarification_requested'
    ) answer on true
    where a.workspace_id = ${workspaceId}::uuid
      and ${mayWaitForViewer("approval", columns, participantId)}
    ${NEWEST_FIRST}`;
}

function selectRequests({
  workspaceId,
  participantId,
}: ParticipantPrincipal): SQL {
  const columns = {
    status: sql`r.status`,
    asker: sql`r.requester_participant_id`,
    asked: sql`r.assignee_participant_id`,
  };
  return sql`select 'request' as kind, r.id, r.conversation_id, r.status,
      case r.awaiting when 'requester' then 'asker' when 'assignee' then 'asked' end as turn,
      ${columns.asker} as asker_id, ${columns.asked} as asked_id, r.title,
      case when r.status = 'requested' then r.created_at else r.updated_at end as waits_since,
      case when r.status = 'submitted' then null
        else least(r.expires_at, r.claim_lease_expires_at) end as closes_at,
      null::uuid as origin_message_id, null::jsonb as question_blocks, null::jsonb as answer_blocks
    from public.requests r
    where r.workspace_id = ${workspaceId}::uuid
      and ${mayWaitForViewer("request", columns, participantId)}
    ${NEWEST_FIRST}`;
}

function selectHandoffs({
  workspaceId,
  participantId,
}: ParticipantPrincipal): SQL {
  const columns = {
    status: sql`h.status`,
    asker: sql`h.sender_participant_id`,
    asked: sql`h.recipient_participant_id`,
  };
  return sql`select 'handoff' as kind, h.id, h.conversation_id, h.status, null as turn,
      ${columns.asker} as asker_id, ${columns.asked} as asked_id, h.title,
      case when h.status = 'open' then h.created_at else h.updated_at end as waits_since,
      null::timestamptz as closes_at, h.origin_message_id,
      null::jsonb as question_blocks, null::jsonb as answer_blocks
    from public.handoffs h
    where h.workspace_id = ${workspaceId}::uuid
      and ${mayWaitForViewer("handoff", columns, participantId)}
    ${NEWEST_FIRST}`;
}

function selectKnowledgeRequests({
  workspaceId,
  participantId,
}: ParticipantPrincipal): SQL {
  const columns = {
    status: sql`k.status`,
    asker: sql`k.requester_participant_id`,
    asked: sql`k.recipient_participant_id`,
  };
  return sql`select 'knowledge_request' as kind, k.id, k.conversation_id, k.status, null as turn,
      ${columns.asker} as asker_id, ${columns.asked} as asked_id,
      left(k.question, ${MAX_TITLE_CHARACTERS}) as title,
      k.created_at as waits_since, k.expires_at as closes_at, k.origin_message_id,
      null::jsonb as question_blocks, null::jsonb as answer_blocks
    from public.knowledge_requests k
    where k.workspace_id = ${workspaceId}::uuid
      and ${mayWaitForViewer("knowledge_request", columns, participantId)}
    ${NEWEST_FIRST}`;
}

interface StoredItem extends Pick<
  WaitingItemFactsRecord,
  | "itemId"
  | "status"
  | "turn"
  | "title"
  | "originMessageId"
  | "waitsSince"
  | "closesAt"
  | "question"
  | "answer"
> {
  readonly conversationId: string;
  readonly askerId: ParticipantId;
  readonly askedId: ParticipantId;
}

function readTalk(blocks: unknown): string | null {
  if (!Array.isArray(blocks)) return null;
  const text = blocks
    .flatMap((block: unknown) =>
      isRecord(block) && typeof block.text === "string" ? [block.text] : [],
    )
    .join("\n");
  return text === "" || text === QUESTION_WITHOUT_TEXT
    ? null
    : Array.from(text).slice(0, MAX_TALK_CHARACTERS).join("");
}

function parseStoredItem(row: unknown): StoredItem | undefined {
  if (
    !isRecord(row) ||
    typeof row.id !== "string" ||
    typeof row.conversation_id !== "string" ||
    typeof row.asker_id !== "string" ||
    typeof row.asked_id !== "string" ||
    typeof row.title !== "string" ||
    typeof row.waits_since_ms !== "number" ||
    !(row.closes_at_ms === null || typeof row.closes_at_ms === "number") ||
    !(row.turn === null || row.turn === "asker" || row.turn === "asked") ||
    !(
      row.origin_message_id === null ||
      typeof row.origin_message_id === "string"
    )
  )
    return undefined;
  const status = WAITING_STATUSES.find((known) => known === row.status);
  const conversationId = parseConversationId(row.conversation_id);
  const askerId = parseParticipantId(row.asker_id);
  const askedId = parseParticipantId(row.asked_id);
  const origin =
    row.origin_message_id === null
      ? null
      : parseMessageId(row.origin_message_id);
  if (
    status === undefined ||
    !conversationId.ok ||
    !askerId.ok ||
    !askedId.ok ||
    origin?.ok === false
  )
    return undefined;
  return {
    itemId: row.id,
    status,
    turn: row.turn,
    title: row.title,
    originMessageId: origin?.value ?? null,
    waitsSince: new Date(row.waits_since_ms),
    closesAt: row.closes_at_ms === null ? null : new Date(row.closes_at_ms),
    question: readTalk(row.question_blocks),
    answer: readTalk(row.answer_blocks),
    conversationId: conversationId.value,
    askerId: askerId.value,
    askedId: askedId.value,
  };
}

const SELECT_BY_KIND = [
  ["approval", selectApprovals],
  ["request", selectRequests],
  ["handoff", selectHandoffs],
  ["knowledge_request", selectKnowledgeRequests],
] as const;

async function loadPeopleInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  participantIds: readonly ParticipantId[],
): Promise<StorageResult<ReadonlyMap<ParticipantId, WaitingPartyRecord>>> {
  const people = new Map<ParticipantId, WaitingPartyRecord>();
  if (participantIds.length === 0) return { ok: true, value: people };
  const rows = await tx.execute(sql`
    select p.id::text as id, p.display_name from public.participants p
    where p.workspace_id = ${principal.workspaceId}::uuid and p.kind = 'human'
      and p.id = any(${toPgUuidArrayLiteral(participantIds)}::uuid[])`);
  for (const row of rows) {
    const id = parseParticipantId(typeof row.id === "string" ? row.id : "");
    if (!id.ok || typeof row.display_name !== "string")
      return corrupt("waiting party");
    people.set(id.value, {
      participantId: id.value,
      displayName: row.display_name,
      kind: "human",
      primaryProvider: null,
      ownerParticipantId: null,
      ownerDisplayName: null,
    });
  }
  return { ok: true, value: people };
}

const peerKey = (conversationId: string, participantId: string) =>
  `${conversationId}:${participantId}`;

async function loadActivePeersInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  items: readonly StoredItem[],
): Promise<ReadonlySet<string>> {
  const conversationIds = new Set(
    items.map(({ conversationId }) => conversationId),
  );
  const participantIds = new Set(
    items.flatMap(({ askerId, askedId }) => [askerId, askedId]),
  );
  const rows = await tx.execute(sql`
    select cm.conversation_id::text as conversation_id, cm.participant_id::text as participant_id
    from public.conversation_members cm
    join public.participants p on p.workspace_id = cm.workspace_id and p.id = cm.participant_id
    where cm.workspace_id = ${principal.workspaceId}::uuid
      and cm.conversation_id = any(${toPgUuidArrayLiteral([...conversationIds])}::uuid[])
      and cm.participant_id = any(${toPgUuidArrayLiteral([...participantIds])}::uuid[])
      and cm.revoked_at is null and p.revoked_at is null`);
  return new Set(
    rows.map((row) =>
      peerKey(String(row.conversation_id), String(row.participant_id)),
    ),
  );
}

export async function listWaitingItemFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  places: HomePlaces,
): Promise<StorageResult<WaitingItemFactsPage>> {
  const conversations = new Map<string, AgentReportConversationRecord>(
    places.conversations,
  );

  const stored: (StoredItem & { readonly kind: WaitingKind })[] = [];
  let hasMoreItems = false;
  for (const [kind, select] of SELECT_BY_KIND) {
    const rows = await tx.execute(sql`
      select id::text, conversation_id::text, status, turn, asker_id::text, asked_id::text, title,
        floor(extract(epoch from waits_since) * 1000)::float8 as waits_since_ms,
        floor(extract(epoch from closes_at) * 1000)::float8 as closes_at_ms,
        origin_message_id::text, question_blocks, answer_blocks
      from (${select(principal)}) item`);
    hasMoreItems ||= rows.length > MAX_WAITING_ITEMS_PER_KIND;
    for (const row of rows.slice(0, MAX_WAITING_ITEMS_PER_KIND)) {
      const item = parseStoredItem(row);
      if (item === undefined) return corrupt("waiting item");
      stored.push({ ...item, kind });
    }
  }
  if (stored.length === 0)
    return { ok: true, value: { facts: [], hasMoreItems } };

  const people = await loadPeopleInTx(tx, principal, [
    ...new Set(stored.flatMap(({ askerId, askedId }) => [askerId, askedId])),
  ]);
  if (!people.ok) return people;
  const activePeers = await loadActivePeersInTx(tx, principal, stored);

  const party = (id: ParticipantId): WaitingPartyRecord | undefined =>
    people.value.get(id) ?? places.ais.get(id);
  const facts: WaitingItemFactsRecord[] = [];
  for (const { conversationId, askerId, askedId, ...item } of stored) {
    const conversation = conversations.get(conversationId);
    const asker = party(askerId);
    const asked = party(askedId);
    if (
      conversation === undefined ||
      asker === undefined ||
      asked === undefined
    )
      return corrupt("waiting item");
    facts.push({
      ...item,
      conversation,
      asker,
      asked,
      isPeerGone: [askerId, askedId].some(
        (id) => !activePeers.has(peerKey(conversationId, id)),
      ),
    });
  }
  return { ok: true, value: { facts, hasMoreItems } };
}

export interface HomeFactsPage {
  readonly tasks: AgentReportFactsPage;
  readonly items: WaitingItemFactsPage;
}

export async function listHomeFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: {
    readonly audience: "mine" | "all";
    readonly includeWaiting: boolean;
  },
): Promise<Result<HomeFactsPage, MessageQueryFailure | StorageFailure>> {
  const places = await loadHomePlacesInTx(tx, principal);
  if (!places.ok) return places;
  const tasks = await listAgentReportFactsInTx(
    tx,
    principal,
    query.audience,
    places.value,
  );
  if (!tasks.ok) return tasks;
  if (!query.includeWaiting)
    return {
      ok: true,
      value: { tasks: tasks.value, items: { facts: [], hasMoreItems: false } },
    };
  const items = await listWaitingItemFactsInTx(tx, principal, places.value);
  return items.ok
    ? { ok: true, value: { tasks: tasks.value, items: items.value } }
    : items;
}

export async function listWaitingItemFacts(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
) {
  return withRlsTransaction(
    rlsDb,
    principal,
    async (tx) => {
      const places = await loadHomePlacesInTx(tx, principal);
      return places.ok
        ? listWaitingItemFactsInTx(tx, principal, places.value)
        : places;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
