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
  isQuestionStatus,
  nameMessageFiles,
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
const MAX_TITLE_CHARACTERS = 120;
const MAX_TALK_CHARACTERS = 2_000;
const MAX_ANSWER_MESSAGES = 5;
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
  readonly about: string | null;
  readonly conversation: AgentReportConversationRecord;
  readonly originMessageId: MessageId | null;
  readonly asker: WaitingPartyRecord;
  readonly asked: WaitingPartyRecord;
  readonly waitsSince: Date;
  readonly closesAt: Date | null;
  readonly goneSide: WaitingSide | null;
  readonly isClaimed: boolean;
  readonly question: string | null;
  readonly answer: string | null;
  readonly isAnswerCut: boolean;
}

export interface WaitingItemFactsPage {
  readonly facts: readonly WaitingItemFactsRecord[];
  readonly hasMoreItems: boolean;
  readonly isReadOnly: boolean;
}

export interface HeldTextRecord {
  readonly heldTextId: string;
  readonly form: "answer" | "message";
  readonly ai: AgentReportAiRecord;
  readonly asker: WaitingPartyRecord;
  readonly conversation: AgentReportConversationRecord;
  readonly title: string | null;
  readonly originMessageId: MessageId | null;
  readonly newestAt: Date;
  readonly closesAt: Date;
}

export interface HeldTextPage {
  readonly texts: readonly HeldTextRecord[];
  readonly hasMoreTexts: boolean;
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
      if (isQuestionStatus(name))
        return sql`(${inStatus} and (${asker} = ${me} or ${asked} = ${me}))`;
      return sql`(${inStatus} and ${side === "asker" ? asker : asked} = ${me})`;
    },
  );
  return sql`(${sql.join(conditions, sql` or `)})`;
}

const NEWEST_FIRST = sql`order by waits_since desc, id limit ${MAX_WAITING_ITEMS_PER_KIND + 1}`;

const NO_TALK = sql`null::text as about, null::jsonb as question_blocks, null::jsonb as answer_blocks, 0 as answer_count`;

function selectApprovals({
  workspaceId,
  participantId,
}: ParticipantPrincipal): SQL {
  const columns = {
    status: sql`a.status`,
    asker: sql`a.requester_participant_id`,
    asked: sql`a.required_approver_participant_id`,
  };
  const inWorkspace = sql`workspace_id = ${workspaceId}::uuid`;
  return sql`with mine as materialized (
      select a.id, a.conversation_id, a.status, ${columns.asker} as asker_id, ${columns.asked} as asked_id,
        a.action as title, left(a.consequences, ${MAX_TITLE_CHARACTERS + 1}) as about, coalesce(a.decided_at, a.created_at) as changed_at, a.expires_at
      from public.approvals a
      where a.${inWorkspace} and ${mayWaitForViewer("approval", columns, participantId)}
    ), talk as materialized (
      select mine.id, mine.conversation_id, mine.asker_id, max(said.sequence) as asked_at,
        (array_agg(said.id order by said.sequence))[1] as origin_message_id,
        (array_agg(said.id order by said.sequence desc))[1] as question_message_id,
        (array_agg(said.blocks order by said.sequence desc)
          filter (where said.kind = 'approval_response'))[1] as question_blocks
      from mine join public.messages said on said.${inWorkspace} and said.correlation_id = mine.id
      where mine.status = 'clarification_requested' and said.kind in ('approval_request', 'approval_response')
      group by mine.id, mine.conversation_id, mine.asker_id
    ), link as materialized (
      select distinct talk.id, talk.conversation_id, talk.asker_id, talk.asked_at, named.message_id
      from talk cross join lateral (values (talk.origin_message_id), (talk.question_message_id)) named(message_id)
    ), named_as_cause as materialized (
      select m.conversation_id, m.causation_id, m.sender_participant_id, m.sequence, m.posted_at, m.blocks
      from (select conversation_id, min(asked_at) as asked_at from talk group by conversation_id) place
      join public.messages m on m.${inWorkspace} and m.conversation_id = place.conversation_id and m.sequence > place.asked_at
      where m.causation_id is not null and m.kind = 'message' and m.deleted_at is null
    ), reply as (
      select link.id, m.sequence, m.posted_at, m.blocks
      from link join public.messages m on m.${inWorkspace} and m.conversation_id = link.conversation_id
        and m.thread_root_message_id = link.message_id and m.sequence > link.asked_at
      where (m.sender_participant_id = link.asker_id) is true and m.kind = 'message' and m.deleted_at is null
      union
      select link.id, m.sequence, m.posted_at, m.blocks
      from link join named_as_cause m on m.conversation_id = link.conversation_id and m.causation_id = link.message_id
      where m.sender_participant_id = link.asker_id and m.sequence > link.asked_at
    ), answer as (
      select placed.id, max(placed.posted_at) as posted_at, count(*)::int as answer_count,
        jsonb_agg(placed.blocks order by placed.sequence) filter (where placed.place <= ${MAX_ANSWER_MESSAGES}) as blocks
      from (select reply.*, row_number() over (partition by reply.id order by reply.sequence) as place from reply) placed
      group by placed.id
    )
    select mine.id, mine.conversation_id, mine.status,
      case when mine.status <> 'clarification_requested' then null
        when answer.posted_at is null then 'asker' else 'asked' end as turn, false as is_claimed,
      mine.asker_id, mine.asked_id, mine.title, mine.about,
      coalesce(answer.posted_at, mine.changed_at) as waits_since, mine.expires_at as closes_at,
      talk.origin_message_id, talk.question_blocks, answer.blocks as answer_blocks, coalesce(answer.answer_count, 0) as answer_count
    from mine left join talk on talk.id = mine.id left join answer on answer.id = mine.id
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
  return sql`select r.id, r.conversation_id, r.status,
      case r.awaiting when 'requester' then 'asker' when 'assignee' then 'asked' end as turn, r.claimable as is_claimed,
      ${columns.asker} as asker_id, ${columns.asked} as asked_id, r.title,
      case when r.status = 'requested' then r.created_at else r.updated_at end as waits_since,
      case when r.status = 'submitted' then null
        else least(r.expires_at, r.claim_lease_expires_at) end as closes_at,
      null::uuid as origin_message_id, ${NO_TALK}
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
  return sql`select h.id, h.conversation_id, h.status, null as turn, false as is_claimed,
      ${columns.asker} as asker_id, ${columns.asked} as asked_id, h.title,
      case when h.status = 'open' then h.created_at else h.updated_at end as waits_since,
      null::timestamptz as closes_at, h.origin_message_id, ${NO_TALK}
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
  return sql`select k.id, k.conversation_id, k.status, null as turn, false as is_claimed,
      ${columns.asker} as asker_id, ${columns.asked} as asked_id,
      left(k.question, ${MAX_TITLE_CHARACTERS + 1}) as title,
      k.created_at as waits_since, k.expires_at as closes_at, k.origin_message_id,
      ${NO_TALK}
    from public.knowledge_requests k
    where k.workspace_id = ${workspaceId}::uuid
      and not exists (
        select 1 from private.find_reply_to_question(
          k.conversation_id, k.origin_message_id, k.requester_participant_id, k.recipient_participant_id, k.expires_at)
      )
      and ${mayWaitForViewer("knowledge_request", columns, participantId)}
    ${NEWEST_FIRST}`;
}

interface StoredItem extends Pick<
  WaitingItemFactsRecord,
  | "itemId"
  | "status"
  | "turn"
  | "title"
  | "about"
  | "originMessageId"
  | "waitsSince"
  | "closesAt"
  | "isClaimed"
  | "question"
  | "answer"
  | "isAnswerCut"
> {
  readonly conversationId: string;
  readonly askerId: ParticipantId;
  readonly askedId: ParticipantId;
}

function readText(blocks: unknown): string | null {
  if (!Array.isArray(blocks)) return null;
  const text = blocks
    .flatMap((block: unknown) =>
      isRecord(block) && typeof block.text === "string" ? [block.text] : [],
    )
    .join("\n");
  if (text === "") return nameMessageFiles(blocks) || null;
  return text === QUESTION_WITHOUT_TEXT ? null : text;
}

function readAnswer(
  messages: unknown,
  count: number,
): Pick<StoredItem, "answer" | "isAnswerCut"> {
  if (!Array.isArray(messages)) return { answer: null, isAnswerCut: false };
  const characters = Array.from(
    messages.flatMap((blocks) => readText(blocks) ?? []).join("\n\n"),
  );
  return {
    answer: characters.slice(0, MAX_TALK_CHARACTERS).join(""),
    isAnswerCut:
      count > messages.length || characters.length > MAX_TALK_CHARACTERS,
  };
}

function shorten(text: string): string {
  const characters = Array.from(text);
  if (characters.length <= MAX_TITLE_CHARACTERS) return text;
  const start = characters.slice(0, MAX_TITLE_CHARACTERS).join("");
  return `${start.replace(/\s+\S*$/u, "")}…`;
}

function parseStoredItem(row: unknown): StoredItem | undefined {
  if (
    !isRecord(row) ||
    typeof row.id !== "string" ||
    typeof row.conversation_id !== "string" ||
    typeof row.asker_id !== "string" ||
    typeof row.asked_id !== "string" ||
    typeof row.title !== "string" ||
    !(row.about === null || typeof row.about === "string") ||
    typeof row.is_claimed !== "boolean" ||
    typeof row.answer_count !== "number" ||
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
    title: row.kind === "knowledge_request" ? shorten(row.title) : row.title,
    about: row.about === null ? null : shorten(row.about),
    originMessageId: origin?.value ?? null,
    waitsSince: new Date(row.waits_since_ms),
    closesAt: row.closes_at_ms === null ? null : new Date(row.closes_at_ms),
    isClaimed: row.is_claimed,
    question: readText(row.question_blocks),
    ...readAnswer(row.answer_blocks, row.answer_count),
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

export async function loadPeopleInTx(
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

export interface ItemSides {
  readonly conversationId: string;
  readonly askerId: string;
  readonly askedId: string;
}

export function goneSideOf(
  { conversationId, askerId, askedId }: ItemSides,
  activePeers: ReadonlySet<string>,
): WaitingSide | null {
  if (!activePeers.has(peerKey(conversationId, askerId))) return "asker";
  return activePeers.has(peerKey(conversationId, askedId)) ? null : "asked";
}

export async function loadActivePeersInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  items: readonly ItemSides[],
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
      and cm.revoked_at is null and p.revoked_at is null
      and (p.kind <> 'external_contact' or exists (
        select 1 from public.contacts c where c.workspace_id = p.workspace_id and c.participant_id = p.id
          and c.status = 'active' and c.revoked_at is null))`);
  return new Set(
    rows.map((row) =>
      peerKey(String(row.conversation_id), String(row.participant_id)),
    ),
  );
}

export async function loadIsReadOnlyInTx(
  tx: RlsTx,
  { workspaceId }: ParticipantPrincipal,
): Promise<boolean> {
  const rows = await tx.execute(sql`
    select w.deletion_scheduled_at is not null
      or coalesce(s.status not in ('beta_active', 'trialing', 'active', 'past_due')
        or (s.status = 'trialing' and s.trial_ends_at <= clock_timestamp())
        or (s.status = 'past_due' and s.grace_ends_at <= clock_timestamp()), false) as is_read_only
    from public.workspaces w left join public.billing_subscriptions s on s.workspace_id = w.id
    where w.id = ${workspaceId}::uuid`);
  return rows[0]?.is_read_only === true;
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
      select ${kind} as kind, id::text, conversation_id::text, status, turn, is_claimed, asker_id::text, asked_id::text, title,
        floor(extract(epoch from waits_since) * 1000)::float8 as waits_since_ms,
        floor(extract(epoch from closes_at) * 1000)::float8 as closes_at_ms, about,
        origin_message_id::text, question_blocks, answer_blocks, answer_count
      from (${select(principal)}) item`);
    hasMoreItems ||= rows.length > MAX_WAITING_ITEMS_PER_KIND;
    for (const row of rows.slice(0, MAX_WAITING_ITEMS_PER_KIND)) {
      const item = parseStoredItem(row);
      if (item === undefined) return corrupt("waiting item");
      stored.push({ ...item, kind });
    }
  }
  const isReadOnly = await loadIsReadOnlyInTx(tx, principal);
  if (stored.length === 0)
    return { ok: true, value: { facts: [], hasMoreItems, isReadOnly } };

  const people = await loadPeopleInTx(tx, principal, [
    ...new Set(stored.flatMap(({ askerId, askedId }) => [askerId, askedId])),
  ]);
  if (!people.ok) return people;
  const activePeers = await loadActivePeersInTx(tx, principal, stored);

  const party = (id: ParticipantId): WaitingPartyRecord | undefined =>
    people.value.get(id) ?? places.ais.get(id);
  const facts: WaitingItemFactsRecord[] = [];
  for (const { conversationId, askerId, askedId, ...item } of stored) {
    const sides = { conversationId, askerId, askedId };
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
      goneSide: goneSideOf(sides, activePeers),
    });
  }
  return { ok: true, value: { facts, hasMoreItems, isReadOnly } };
}

const CONVERSATION_KINDS = [
  "public_channel",
  "private_channel",
  "dm",
  "group_dm",
] as const satisfies readonly AgentReportConversationRecord["kind"][];

const isTextOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

interface StoredHeldText extends Omit<HeldTextRecord, "ai" | "asker"> {
  readonly aiId: ParticipantId;
  readonly askerId: ParticipantId;
}

function parseHeldText(row: unknown): StoredHeldText | undefined {
  if (
    !isRecord(row) ||
    typeof row.held_text_id !== "string" ||
    (row.form !== "answer" && row.form !== "message") ||
    typeof row.conversation_id !== "string" ||
    typeof row.agent_participant_id !== "string" ||
    typeof row.asker_participant_id !== "string" ||
    !isTextOrNull(row.channel_slug) ||
    !isTextOrNull(row.channel_name) ||
    !isTextOrNull(row.title) ||
    !isTextOrNull(row.origin_message_id) ||
    typeof row.is_archived !== "boolean" ||
    typeof row.waits_since_ms !== "number" ||
    typeof row.closes_at_ms !== "number"
  )
    return undefined;
  const kind = CONVERSATION_KINDS.find(
    (known) => known === row.conversation_kind,
  );
  const conversationId = parseConversationId(row.conversation_id);
  const aiId = parseParticipantId(row.agent_participant_id);
  const askerId = parseParticipantId(row.asker_participant_id);
  const origin =
    row.origin_message_id === null
      ? null
      : parseMessageId(row.origin_message_id);
  if (
    kind === undefined ||
    !conversationId.ok ||
    !aiId.ok ||
    !askerId.ok ||
    origin?.ok === false
  )
    return undefined;
  return {
    heldTextId: row.held_text_id,
    form: row.form,
    aiId: aiId.value,
    askerId: askerId.value,
    conversation: {
      conversationId: conversationId.value,
      kind,
      channelSlug: row.channel_slug,
      channelName: row.channel_name,
      archived: row.is_archived,
    },
    title: row.title === null ? null : shorten(row.title),
    originMessageId: origin?.value ?? null,
    newestAt: new Date(row.waits_since_ms),
    closesAt: new Date(row.closes_at_ms),
  };
}

export async function listHeldTextsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  places: HomePlaces,
): Promise<StorageResult<HeldTextPage>> {
  const rows = await tx.execute(sql`
    select held_text_id::text, form, conversation_id::text, conversation_kind, channel_slug, channel_name, is_archived,
      agent_participant_id::text, asker_participant_id::text, title, origin_message_id::text,
      floor(extract(epoch from waits_since) * 1000)::float8 as waits_since_ms,
      floor(extract(epoch from closes_at) * 1000)::float8 as closes_at_ms
    from private.list_held_texts_in_tx(${MAX_WAITING_ITEMS_PER_KIND + 1})`);
  const stored: StoredHeldText[] = [];
  for (const row of rows.slice(0, MAX_WAITING_ITEMS_PER_KIND)) {
    const text = parseHeldText(row);
    if (text === undefined) return corrupt("held text");
    stored.push(text);
  }
  const people = await loadPeopleInTx(tx, principal, [
    ...new Set(stored.map(({ askerId }) => askerId)),
  ]);
  if (!people.ok) return people;
  const texts: HeldTextRecord[] = [];
  for (const { aiId, askerId, ...text } of stored) {
    const ai = places.ais.get(aiId);
    const asker = people.value.get(askerId) ?? places.ais.get(askerId);
    if (ai === undefined || asker === undefined) return corrupt("held text");
    texts.push({ ...text, ai, asker });
  }
  return {
    ok: true,
    value: { texts, hasMoreTexts: rows.length > MAX_WAITING_ITEMS_PER_KIND },
  };
}

export interface HomeFactsPage {
  readonly tasks: AgentReportFactsPage;
  readonly items: WaitingItemFactsPage;
  readonly held: HeldTextPage;
}

export async function listHomeFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: {
    readonly audience: "mine" | "all";
    readonly includeWaiting: boolean;
    readonly includeHeld: boolean;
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
  const items: StorageResult<WaitingItemFactsPage> = query.includeWaiting
    ? await listWaitingItemFactsInTx(tx, principal, places.value)
    : {
        ok: true,
        value: { facts: [], hasMoreItems: false, isReadOnly: false },
      };
  if (!items.ok) return items;
  const held: StorageResult<HeldTextPage> = query.includeHeld
    ? await listHeldTextsInTx(tx, principal, places.value)
    : { ok: true, value: { texts: [], hasMoreTexts: false } };
  if (!held.ok) return held;
  return {
    ok: true,
    value: { tasks: tasks.value, items: items.value, held: held.value },
  };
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
