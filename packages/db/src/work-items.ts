import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
} from "@nech/auth";
import { isQuestionStatus, type WaitingSide } from "@nech/contracts";
import { sql, type SQL } from "drizzle-orm";
import {
  corrupt,
  loadHomePlacesInTx,
  type AgentReportConversationRecord,
  type HomePlaces,
  type StorageResult,
} from "./agent-reports";
import { toPgUuidArrayLiteral } from "./messaging";
import {
  REQUEST_OPEN_STATUSES,
  REQUEST_STATUS_VALUES,
  type RequestAwaiting,
  type RequestStatus,
} from "./requests";
import { isRecord, type RlsTx, type StorageFailure } from "./rls";
import {
  goneSideOf,
  loadActivePeersInTx,
  loadIsReadOnlyInTx,
  loadPeopleInTx,
  type WaitingPartyRecord,
} from "./waiting-items";

export const MAX_OPEN_WORK_ITEMS = 5_000;

const HANDOFF_OPEN_STATUSES = [
  "open",
  "accepted",
  "needs_clarification",
  "returned",
] as const;
const HANDOFF_STATUSES = [
  ...HANDOFF_OPEN_STATUSES,
  "completed",
  "declined",
  "cancelled",
] as const;
const OPEN_STATUSES = [...REQUEST_OPEN_STATUSES, ...HANDOFF_OPEN_STATUSES];
const CLOSED_WORDS = ["declined", "failed", "cancelled", "expired"] as const;

interface WorkRowFacts {
  readonly itemId: string;
  readonly title: string;
  readonly changedAt: Date;
}

interface WorkRequestRow extends WorkRowFacts {
  readonly kind: "request";
  readonly status: RequestStatus;
  readonly awaiting: RequestAwaiting | null;
  readonly isClaimable: boolean;
  readonly requiresReview: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly expiresAt: Date;
  readonly leaseExpiresAt: Date | null;
}

interface WorkHandoffRow extends WorkRowFacts {
  readonly kind: "handoff";
  readonly status: (typeof HANDOFF_STATUSES)[number];
}

type WorkRow = WorkRequestRow | WorkHandoffRow;

interface WorkRowPlace {
  readonly conversation: AgentReportConversationRecord;
  readonly starter: WaitingPartyRecord;
  readonly goneSide: WaitingSide | null;
}

export type WorkItemFactsRecord = WorkRowPlace &
  (
    | (WorkRequestRow & { readonly holder: WaitingPartyRecord | null })
    | (WorkHandoffRow & { readonly holder: WaitingPartyRecord })
  );

export interface WorkReaderRecord {
  readonly capabilities: readonly string[] | null;
  readonly conversationIds: ReadonlySet<ConversationId>;
}

export interface WorkSnapshotRecord {
  readonly open: readonly WorkItemFactsRecord[];
  readonly hasMoreOpenItems: boolean;
  readonly closed: {
    readonly counts: Readonly<
      Record<"finished" | (typeof CLOSED_WORDS)[number], number>
    >;
    readonly rowsOfState: readonly WorkItemFactsRecord[];
  };
  readonly people: ReadonlyMap<ParticipantId, WorkReaderRecord>;
  readonly isWorkspaceWritable: boolean;
}

export interface ReadWorkQueryRecord {
  readonly conversationId?: ConversationId | undefined;
  readonly holderParticipantId?: ParticipantId | undefined;
  readonly starterParticipantId?: ParticipantId | undefined;
  readonly kind?: "request" | "handoff" | undefined;
  readonly state?: string | undefined;
  readonly show?:
    | {
        readonly by: "waiting" | "fits" | "hands";
        readonly participantId: ParticipantId;
      }
    | { readonly by: "open" }
    | undefined;
  readonly windows: { readonly finished: number; readonly closed: number };
}

export interface WorkItemRef {
  readonly kind: "request" | "handoff";
  readonly itemId: string;
}

export type WorkLineQueryRecord = WorkItemRef & {
  readonly source: "question" | "changes" | "result" | "reason";
};

export interface WorkItemDetailRecord {
  readonly item: WorkItemFactsRecord;
  readonly origin: {
    readonly messageId: MessageId;
    readonly threadRootMessageId: MessageId;
  } | null;
  readonly isWorkspaceWritable: boolean;
  readonly viewer: {
    readonly capabilities: readonly string[];
    readonly canManageWorkspace: boolean;
  };
}

export type WorkQueryFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | {
      readonly _tag: "RequestUnavailable" | "HandoffUnavailable";
      readonly reason: string;
    };

type WorkResult<T> = Result<T, WorkQueryFailure | StorageFailure>;

function refuseScopes(
  principal: ParticipantPrincipal,
): { readonly ok: false; readonly error: WorkQueryFailure } | null {
  const missing = (["requests:read", "handoffs:read"] as const).find(
    (scope) => !principal.scopes.includes(scope),
  );
  return missing === undefined
    ? null
    : {
        ok: false,
        error: { _tag: "Forbidden", reason: `missing ${missing} scope` },
      };
}

const isId = (column: SQL, id: string | undefined): SQL =>
  id === undefined ? sql`` : sql` and ${column} = ${id}::uuid`;

function selectRequests(
  { workspaceId }: ParticipantPrincipal,
  query: Omit<ReadWorkQueryRecord, "windows">,
  condition: SQL,
): SQL {
  return sql`
    select 'request' as kind, r.id, r.conversation_id, r.status, r.title,
      r.requester_participant_id as starter_id, r.assignee_participant_id as holder_id,
      r.awaiting, r.claimable as is_claimable, r.required_capabilities,
      r.expires_at, r.claim_lease_expires_at as lease_expires_at,
      case when r.claim_lease_expires_at is null then coalesce(r.terminal_at, r.updated_at)
        else (select t.occurred_at from public.request_transitions t
          where t.workspace_id = r.workspace_id and t.request_id = r.id and t.seq = r.transition_count)
        end as changed_at,
      r.requires_review
    from public.requests r
    where r.workspace_id = ${workspaceId}::uuid and r.${condition}
      ${isId(sql`r.conversation_id`, query.conversationId)}
      ${isId(sql`r.assignee_participant_id`, query.holderParticipantId)}
      ${isId(sql`r.requester_participant_id`, query.starterParticipantId)}`;
}

function selectHandoffs(
  { workspaceId }: ParticipantPrincipal,
  query: Omit<ReadWorkQueryRecord, "windows">,
  condition: SQL,
): SQL {
  return sql`
    select 'handoff' as kind, h.id, h.conversation_id, h.status, h.title,
      h.sender_participant_id as starter_id, h.recipient_participant_id as holder_id,
      null::text as awaiting, false as is_claimable, '{}'::text[] as required_capabilities,
      null::timestamptz as expires_at, null::timestamptz as lease_expires_at,
      coalesce(h.closed_at, h.updated_at) as changed_at,
      false as requires_review
    from public.handoffs h
    where h.workspace_id = ${workspaceId}::uuid and h.${condition}
      ${isId(sql`h.conversation_id`, query.conversationId)}
      ${isId(sql`h.recipient_participant_id`, query.holderParticipantId)}
      ${isId(sql`h.sender_participant_id`, query.starterParticipantId)}`;
}

function selectWork(
  principal: ParticipantPrincipal,
  query: Omit<ReadWorkQueryRecord, "windows">,
  condition: SQL,
): SQL {
  switch (query.kind) {
    case "request":
      return selectRequests(principal, query, condition);
    case "handoff":
      return selectHandoffs(principal, query, condition);
    case undefined:
      return sql`${selectRequests(principal, query, condition)}
        union all ${selectHandoffs(principal, query, condition)}`;
    default: {
      const unhandled: never = query.kind;
      return unhandled;
    }
  }
}

const isActivePerson = sql`p.revoked_at is null and (p.kind <> 'external_contact' or exists (
  select 1 from public.contacts c where c.workspace_id = p.workspace_id and c.participant_id = p.id
    and c.status = 'active' and c.revoked_at is null))`;

const inStatuses = (statuses: readonly string[]): SQL =>
  sql`status = any(${`{${statuses.join(",")}}`}::text[])`;

interface StoredRow {
  readonly row: WorkRow;
  readonly conversationId: ConversationId;
  readonly starterId: ParticipantId;
  readonly holderId: ParticipantId | null;
}

const isTextArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

function parseWorkRow(row: Record<string, unknown>): WorkRow | undefined {
  if (
    typeof row.id !== "string" ||
    typeof row.title !== "string" ||
    typeof row.changed_at_ms !== "number"
  )
    return undefined;
  const facts = {
    itemId: row.id,
    title: row.title,
    changedAt: new Date(row.changed_at_ms),
  };
  if (row.kind === "handoff") {
    const status = HANDOFF_STATUSES.find((known) => known === row.status);
    return status === undefined
      ? undefined
      : { ...facts, kind: "handoff", status };
  }
  const status = REQUEST_STATUS_VALUES.find((known) => known === row.status);
  if (
    row.kind !== "request" ||
    status === undefined ||
    typeof row.is_claimable !== "boolean" ||
    typeof row.requires_review !== "boolean" ||
    typeof row.expires_at_ms !== "number" ||
    !isTextArray(row.required_capabilities) ||
    !(
      row.lease_expires_at_ms === null ||
      typeof row.lease_expires_at_ms === "number"
    ) ||
    !(
      row.awaiting === null ||
      row.awaiting === "requester" ||
      row.awaiting === "assignee"
    )
  )
    return undefined;
  return {
    ...facts,
    kind: "request",
    status,
    awaiting: row.awaiting,
    isClaimable: row.is_claimable,
    requiresReview: row.requires_review,
    requiredCapabilities: row.required_capabilities,
    expiresAt: new Date(row.expires_at_ms),
    leaseExpiresAt:
      row.lease_expires_at_ms === null
        ? null
        : new Date(row.lease_expires_at_ms),
  };
}

function parseStoredRow(stored: unknown): StoredRow | undefined {
  if (
    !isRecord(stored) ||
    typeof stored.conversation_id !== "string" ||
    typeof stored.starter_id !== "string" ||
    !(stored.holder_id === null || typeof stored.holder_id === "string")
  )
    return undefined;
  const row = parseWorkRow(stored);
  const conversationId = parseConversationId(stored.conversation_id);
  const starterId = parseParticipantId(stored.starter_id);
  const holderId =
    stored.holder_id === null ? null : parseParticipantId(stored.holder_id);
  if (
    row === undefined ||
    !conversationId.ok ||
    !starterId.ok ||
    holderId?.ok === false
  )
    return undefined;
  return {
    row,
    conversationId: conversationId.value,
    starterId: starterId.value,
    holderId: holderId?.value ?? null,
  };
}

async function loadNewestRowsInTx(
  tx: RlsTx,
  work: SQL,
  limit: number,
  keptPeople: readonly ParticipantId[] = [],
): Promise<StorageResult<readonly StoredRow[]>> {
  if (limit === 0) return { ok: true, value: [] };
  const kept = sql`any(${toPgUuidArrayLiteral(keptPeople)}::uuid[])`;
  const rows = await tx.execute(sql`
    select kind, id::text as id, conversation_id::text as conversation_id, status, title,
      starter_id::text as starter_id, holder_id::text as holder_id, awaiting, is_claimable,
      required_capabilities, requires_review, changed_at_ms,
      floor(extract(epoch from expires_at) * 1000)::float8 as expires_at_ms,
      floor(extract(epoch from lease_expires_at) * 1000)::float8 as lease_expires_at_ms
    from (
      select work.*, floor(extract(epoch from work.changed_at) * 1000)::float8 as changed_at_ms
      from (${work}) work
    ) item
    order by (item.starter_id = ${kept} or item.holder_id = ${kept}) is true desc, item.changed_at_ms desc, item.id desc
    limit ${limit}`);
  const parsed: StoredRow[] = [];
  for (const row of rows) {
    const stored = parseStoredRow(row);
    if (stored === undefined) return corrupt("work item");
    parsed.push(stored);
  }
  return { ok: true, value: parsed };
}

function needsStateOfBothSides(
  { row, conversationId, starterId, holderId }: StoredRow,
  { conversations }: HomePlaces,
  viewerId: ParticipantId,
): boolean {
  return (
    starterId === viewerId ||
    holderId === viewerId ||
    isQuestionStatus(row.status) ||
    (row.kind === "request" && row.isClaimable) ||
    (row.kind === "handoff" && conversations.get(conversationId)?.kind === "dm")
  );
}

async function loadGonePeopleInTx(
  tx: RlsTx,
  { workspaceId }: ParticipantPrincipal,
  participantIds: readonly ParticipantId[],
): Promise<ReadonlySet<unknown>> {
  const rows = await tx.execute(sql`
    select p.id::text as id from public.participants p
    where p.workspace_id = ${workspaceId}::uuid
      and p.id = any(${toPgUuidArrayLiteral(participantIds)}::uuid[])
      and not (${isActivePerson})`);
  return new Set(rows.map(({ id }) => id));
}

async function placeRowsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  places: HomePlaces,
  stored: readonly StoredRow[],
  isStateNeeded: (row: StoredRow) => boolean,
): Promise<StorageResult<readonly WorkItemFactsRecord[]>> {
  if (stored.length === 0) return { ok: true, value: [] };
  const sidesOf = ({ starterId, holderId }: StoredRow) =>
    holderId === null ? [starterId] : [starterId, holderId];
  const sides = [...new Set(stored.flatMap(sidesOf))];
  const people = await loadPeopleInTx(
    tx,
    principal,
    sides.filter((id) => !places.ais.has(id)),
  );
  if (!people.ok) return people;
  const gonePeople = await loadGonePeopleInTx(tx, principal, sides);
  const toItemSides = (row: StoredRow) => ({
    conversationId: row.conversationId,
    askerId: row.starterId,
    askedId: row.holderId ?? row.starterId,
  });
  const withState = stored.filter(isStateNeeded);
  const activePeers =
    withState.length === 0
      ? new Set<string>()
      : await loadActivePeersInTx(tx, principal, withState.map(toItemSides));
  const partyOf = (id: ParticipantId) =>
    people.value.get(id) ?? places.ais.get(id);

  const placed: WorkItemFactsRecord[] = [];
  for (const entry of stored) {
    const { row, starterId, holderId, conversationId } = entry;
    const conversation = places.conversations.get(conversationId);
    const starter = partyOf(starterId);
    const holder = holderId === null ? null : partyOf(holderId);
    if (
      conversation === undefined ||
      starter === undefined ||
      holder === undefined
    )
      return corrupt("work item");
    const place = {
      conversation,
      starter,
      goneSide: isStateNeeded(entry)
        ? goneSideOf(toItemSides(entry), activePeers)
        : gonePeople.has(starterId)
          ? "asker"
          : gonePeople.has(holderId)
            ? "asked"
            : null,
    };
    if (row.kind === "request") placed.push({ ...row, ...place, holder });
    else if (holder === null) return corrupt("work item");
    else placed.push({ ...row, ...place, holder });
  }
  return { ok: true, value: placed };
}

async function countClosedInTx(
  tx: RlsTx,
  work: SQL,
): Promise<StorageResult<WorkSnapshotRecord["closed"]["counts"]>> {
  const rows = await tx.execute(
    sql`select status, count(*)::int as count from (${work}) work group by status`,
  );
  const byStatus = new Map(rows.map((row) => [row.status, row.count]));
  const countOf = (status: string) => {
    const count = byStatus.get(status);
    return typeof count === "number" ? count : 0;
  };
  return {
    ok: true,
    value: {
      finished: countOf("completed"),
      declined: countOf("declined"),
      failed: countOf("failed"),
      cancelled: countOf("cancelled"),
      expired: countOf("expired"),
    },
  };
}

async function loadReadersInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  participantIds: readonly ParticipantId[],
): Promise<StorageResult<ReadonlyMap<ParticipantId, WorkReaderRecord>>> {
  const rows = await tx.execute(sql`
    select p.id::text as id,
      case when p.kind = 'external_contact' then null else p.capabilities end as capabilities,
      array(select cm.conversation_id::text from public.conversation_members cm
        where cm.workspace_id = p.workspace_id and cm.participant_id = p.id and cm.revoked_at is null) as conversation_ids
    from public.participants p
    where p.workspace_id = ${principal.workspaceId}::uuid and ${isActivePerson}
      and p.id = any(${toPgUuidArrayLiteral([...new Set(participantIds)])}::uuid[])`);
  const readers = new Map<ParticipantId, WorkReaderRecord>();
  for (const row of rows) {
    const id = parseParticipantId(typeof row.id === "string" ? row.id : "");
    if (
      !id.ok ||
      !(row.capabilities === null || isTextArray(row.capabilities)) ||
      !isTextArray(row.conversation_ids)
    )
      return corrupt("work reader");
    const conversationIds = new Set<ConversationId>();
    for (const text of row.conversation_ids) {
      const conversationId = parseConversationId(text);
      if (!conversationId.ok) return corrupt("work reader");
      conversationIds.add(conversationId.value);
    }
    readers.set(id.value, { capabilities: row.capabilities, conversationIds });
  }
  return { ok: true, value: readers };
}

function closedStatusesOf(state: string | undefined): {
  readonly finished: boolean;
  readonly words: readonly string[];
} {
  if (state === undefined) return { finished: true, words: CLOSED_WORDS };
  return {
    finished: state === "finished",
    words: CLOSED_WORDS.filter((word) => state === "closed" || state === word),
  };
}

export async function readWorkInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ReadWorkQueryRecord,
  maxOpenItems: number = MAX_OPEN_WORK_ITEMS,
): Promise<WorkResult<WorkSnapshotRecord>> {
  const refusal = refuseScopes(principal);
  if (refusal !== null) return refusal;
  await tx.execute(sql`set local statement_timeout = '5s'`);
  const places = await loadHomePlacesInTx(tx, principal);
  if (!places.ok) return places;

  const work = (statuses: readonly string[]) =>
    selectWork(principal, query, inStatuses(statuses));
  const askedAbout = [
    principal.participantId,
    ...(query.show === undefined || query.show.by === "open"
      ? []
      : [query.show.participantId]),
  ];
  const open = await loadNewestRowsInTx(
    tx,
    work(OPEN_STATUSES),
    maxOpenItems + 1,
    askedAbout,
  );
  if (!open.ok) return open;
  const counts = await countClosedInTx(
    tx,
    work(["completed", ...CLOSED_WORDS]),
  );
  if (!counts.ok) return counts;
  const wanted = closedStatusesOf(query.state);
  const isClosedHidden = query.show !== undefined;
  const finished = await loadNewestRowsInTx(
    tx,
    work(["completed"]),
    isClosedHidden || !wanted.finished ? 0 : query.windows.finished,
  );
  if (!finished.ok) return finished;
  const ended = await loadNewestRowsInTx(
    tx,
    work(wanted.words),
    isClosedHidden || wanted.words.length === 0 ? 0 : query.windows.closed,
  );
  if (!ended.ok) return ended;

  const place = (rows: readonly StoredRow[]) =>
    placeRowsInTx(tx, principal, places.value, rows, (row) =>
      needsStateOfBothSides(row, places.value, principal.participantId),
    );
  const openItems = await place(open.value.slice(0, maxOpenItems));
  if (!openItems.ok) return openItems;
  const closedItems = await place([...finished.value, ...ended.value]);
  if (!closedItems.ok) return closedItems;
  const people = await loadReadersInTx(tx, principal, askedAbout);
  if (!people.ok) return people;
  return {
    ok: true,
    value: {
      open: openItems.value,
      hasMoreOpenItems: open.value.length > maxOpenItems,
      closed: { counts: counts.value, rowsOfState: closedItems.value },
      people: people.value,
      isWorkspaceWritable: !(await loadIsReadOnlyInTx(tx, principal)),
    },
  };
}

const STORED_LINE_CHARACTERS = 1_000;
const REDACTED_TEXT = "[redacted]";
const NOTE_ACTIONS: Readonly<
  Record<Exclude<WorkLineQueryRecord["source"], "result">, readonly string[]>
> = {
  question: ["ask_input", "ask_clarification"],
  changes: ["return"],
  reason: ["decline", "fail", "cancel"],
};

function selectNotes(
  { workspaceId }: ParticipantPrincipal,
  lines: readonly WorkLineQueryRecord[],
): SQL[] {
  const idsOf = (kind: WorkItemRef["kind"], source: string) =>
    toPgUuidArrayLiteral(
      lines
        .filter((line) => line.kind === kind && line.source === source)
        .map(({ itemId }) => itemId),
    );
  const notes = (["question", "changes", "reason"] as const).flatMap(
    (source) => {
      const actions = `{${NOTE_ACTIONS[source].join(",")}}`;
      return [
        sql`select asked.id, (select t.note from public.request_transitions t
            where t.workspace_id = ${workspaceId}::uuid and t.request_id = asked.id
              and t.action = any(${actions}::text[])
            order by t.seq desc limit 1) as text
          from unnest(${idsOf("request", source)}::uuid[]) as asked(id)`,
        sql`select asked.id, (select t.note from public.handoff_transitions t
            where t.workspace_id = ${workspaceId}::uuid and t.handoff_id = asked.id
              and t.action = any(${actions}::text[])
            order by t.created_at desc, t.id desc limit 1) as text
          from unnest(${idsOf("handoff", source)}::uuid[]) as asked(id)`,
      ];
    },
  );
  return [
    ...notes,
    sql`select asked.id, (select r.text from public.request_responses r
        where r.workspace_id = ${workspaceId}::uuid and r.request_id = asked.id
        order by r.attempt desc limit 1) as text
      from unnest(${idsOf("request", "result")}::uuid[]) as asked(id)`,
    sql`select h.id, h.result_summary as text from public.handoffs h
      where h.workspace_id = ${workspaceId}::uuid
        and h.id = any(${idsOf("handoff", "result")}::uuid[])`,
  ];
}

export async function readWorkLinesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  lines: readonly WorkLineQueryRecord[],
): Promise<WorkResult<ReadonlyMap<string, string>>> {
  if (lines.length === 0) return { ok: true, value: new Map() };
  const rows = await tx.execute(sql`
    select line.id::text as id, left(ltrim(line.text, E' \t\r\n'), ${STORED_LINE_CHARACTERS}) as text
    from (${sql.join(selectNotes(principal, lines), sql` union all `)}) line
    where line.text <> ${REDACTED_TEXT}`);
  const texts = new Map<string, string>();
  for (const { id, text } of rows) {
    if (typeof id !== "string" || typeof text !== "string")
      return corrupt("work line");
    texts.set(id, text);
  }
  return { ok: true, value: texts };
}

async function loadOriginInTx(
  tx: RlsTx,
  { workspaceId }: ParticipantPrincipal,
  { kind, itemId }: WorkItemRef,
): Promise<StorageResult<WorkItemDetailRecord["origin"]>> {
  const messageId =
    kind === "request"
      ? sql`(select t.message_id from public.request_transitions t
          where t.workspace_id = ${workspaceId}::uuid and t.request_id = ${itemId}::uuid and t.seq = 0)`
      : sql`(select h.origin_message_id from public.handoffs h
          where h.workspace_id = ${workspaceId}::uuid and h.id = ${itemId}::uuid)`;
  const [row] = await tx.execute(sql`
    select m.id::text as id, coalesce(m.thread_root_message_id, m.id)::text as root_id
    from public.messages m where m.workspace_id = ${workspaceId}::uuid and m.id = ${messageId}`);
  if (row === undefined) return { ok: true, value: null };
  const origin = parseMessageId(String(row.id));
  const root = parseMessageId(String(row.root_id));
  return origin.ok && root.ok
    ? {
        ok: true,
        value: { messageId: origin.value, threadRootMessageId: root.value },
      }
    : corrupt("work origin");
}

export async function readWorkItemInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  ref: WorkItemRef,
): Promise<WorkResult<WorkItemDetailRecord>> {
  const refusal = refuseScopes(principal);
  if (refusal !== null) return refusal;
  await tx.execute(sql`set local statement_timeout = '5s'`);
  const stored = await loadNewestRowsInTx(
    tx,
    selectWork(principal, { kind: ref.kind }, sql`id = ${ref.itemId}::uuid`),
    1,
  );
  if (!stored.ok) return stored;
  const [row] = stored.value;
  if (row === undefined)
    return {
      ok: false,
      error:
        ref.kind === "request"
          ? {
              _tag: "RequestUnavailable",
              reason: "request not found or not accessible",
            }
          : { _tag: "HandoffUnavailable", reason: "handoff is unavailable" },
    };
  const places = await loadHomePlacesInTx(tx, principal, row.conversationId);
  if (!places.ok) return places;
  const placed = await placeRowsInTx(
    tx,
    principal,
    places.value,
    [row],
    () => true,
  );
  if (!placed.ok) return placed;
  const origin = await loadOriginInTx(tx, principal, ref);
  if (!origin.ok) return origin;
  const [viewer] = await tx.execute(sql`
    select private.is_workspace_admin() as can_manage_workspace, p.capabilities from public.participants p
    where p.workspace_id = ${principal.workspaceId}::uuid and p.id = ${principal.participantId}::uuid`);
  const [item] = placed.value;
  if (
    item === undefined ||
    viewer === undefined ||
    typeof viewer.can_manage_workspace !== "boolean" ||
    !isTextArray(viewer.capabilities)
  )
    return corrupt("work item");
  return {
    ok: true,
    value: {
      item,
      origin: origin.value,
      isWorkspaceWritable: !(await loadIsReadOnlyInTx(tx, principal)),
      viewer: {
        capabilities: viewer.capabilities,
        canManageWorkspace: viewer.can_manage_workspace,
      },
    },
  };
}

export async function listSharedChatsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  participantId: ParticipantId,
): Promise<StorageResult<readonly AgentReportConversationRecord[]>> {
  const places = await loadHomePlacesInTx(tx, principal);
  if (!places.ok) return places;
  const readers = await loadReadersInTx(tx, principal, [participantId]);
  if (!readers.ok) return readers;
  const theirs = readers.value.get(participantId)?.conversationIds;
  return {
    ok: true,
    value: [...places.value.conversations.values()].filter(
      ({ conversationId, archived }) =>
        !archived && theirs?.has(conversationId) === true,
    ),
  };
}
