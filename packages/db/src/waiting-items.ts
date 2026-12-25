import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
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
  loadAisInTx,
  loadReadableConversationsInTx,
  type AgentReportAiRecord,
  type AgentReportConversationRecord,
  type StorageResult,
} from "./agent-reports";
import { toPgUuidArrayLiteral } from "./messaging";
import { isRecord, withRlsTransaction, type RlsDb, type RlsTx } from "./rls";

export const MAX_WAITING_ITEMS_PER_KIND = 500;
const MAX_TITLE_CHARACTERS = 300;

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
      answer.origin_message_id
    from public.approvals a
    left join lateral (
      select talk.origin_message_id, reply.posted_at
      from (
        select max(said.sequence) as asked_at,
          (array_agg(said.id order by said.sequence))[1] as origin_message_id,
          (array_agg(said.id order by said.sequence desc))[1] as question_message_id
        from public.messages said
        where said.workspace_id = a.workspace_id and said.correlation_id = a.id
          and said.kind in ('approval_request', 'approval_response')
      ) talk
      left join lateral (
        select m.posted_at from public.messages m
        where m.workspace_id = a.workspace_id and m.conversation_id = a.conversation_id
          and m.sequence > talk.asked_at
          and m.sender_participant_id = a.requester_participant_id
          and m.kind = 'message' and m.deleted_at is null
          and (m.thread_root_message_id = talk.origin_message_id
            or m.thread_root_message_id = talk.question_message_id
            or m.causation_id = talk.origin_message_id
            or m.causation_id = talk.question_message_id)
        order by m.sequence desc limit 1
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
      null::uuid as origin_message_id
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
      null::timestamptz as closes_at, h.origin_message_id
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
      k.created_at as waits_since, k.expires_at as closes_at, k.origin_message_id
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
> {
  readonly conversationId: string;
  readonly askerId: ParticipantId;
  readonly askedId: ParticipantId;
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

async function loadDirectChatsWithoutPeerInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (conversationIds.length === 0) return new Set();
  const rows = await tx.execute(sql`
    select c.id::text as id from unnest(${toPgUuidArrayLiteral(conversationIds)}::uuid[]) c(id)
    where not exists (
      select 1 from public.conversation_members cm
      join public.participants p on p.workspace_id = cm.workspace_id and p.id = cm.participant_id
      where cm.workspace_id = ${principal.workspaceId}::uuid and cm.conversation_id = c.id
        and cm.participant_id <> ${principal.participantId}::uuid
        and cm.revoked_at is null and p.revoked_at is null)`);
  return new Set(rows.map((row) => String(row.id)));
}

export async function listWaitingItemFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<StorageResult<WaitingItemFactsPage>> {
  const readable = await loadReadableConversationsInTx(tx, principal);
  if (!readable.ok) return readable;
  const conversations = new Map<string, AgentReportConversationRecord>(
    readable.value,
  );

  const stored: (StoredItem & { readonly kind: WaitingKind })[] = [];
  let hasMoreItems = false;
  for (const [kind, select] of SELECT_BY_KIND) {
    const rows = await tx.execute(sql`
      select id::text, conversation_id::text, status, turn, asker_id::text, asked_id::text, title,
        floor(extract(epoch from waits_since) * 1000)::float8 as waits_since_ms,
        floor(extract(epoch from closes_at) * 1000)::float8 as closes_at_ms,
        origin_message_id::text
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

  const ais = await loadAisInTx(tx, principal);
  if (!ais.ok) return ais;
  const people = await loadPeopleInTx(tx, principal, [
    ...new Set(stored.flatMap(({ askerId, askedId }) => [askerId, askedId])),
  ]);
  if (!people.ok) return people;
  const chatsWithoutPeer = await loadDirectChatsWithoutPeerInTx(tx, principal, [
    ...new Set(
      stored
        .map(({ conversationId }) => conversationId)
        .filter((id) => conversations.get(id)?.kind === "dm"),
    ),
  ]);

  const party = (id: ParticipantId): WaitingPartyRecord | undefined =>
    people.value.get(id) ?? ais.value.get(id);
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
      isPeerGone: chatsWithoutPeer.has(conversationId),
    });
  }
  return { ok: true, value: { facts, hasMoreItems } };
}

export async function listWaitingItemFacts(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
) {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) => listWaitingItemFactsInTx(tx, principal),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
