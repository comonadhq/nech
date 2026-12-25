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
import {
  summarizeAgentReport,
  REPORT_TAGS,
  WORKFLOW_STATUS_TAGS,
  type AgentReportSummary,
  type ReportTag,
  type WorkflowStatusTag,
} from "@nech/contracts";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  loadMentionsByMessageIdsInTx,
  toPgUuidArrayLiteral,
  type MessageQueryFailure,
} from "./messaging";
import {
  isRecord,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  channels,
  connections,
  conversationMembers,
  conversations,
  messageMentions,
  participants,
} from "./schema/workspaces";

export const MAX_CHECKED_ROOTS = 1_500;
const MAX_CHECKED_MENTIONS = 200;
const MAX_CHECKED_REPLIES_PER_ROOT = 100;
export const MAX_CHECKED_REPLIES = 3_000;
const toTagPattern = (tags: readonly string[]) => `\\[(${tags.join("|")})\\]`;
const TAG_TEXT_PATTERN = toTagPattern(REPORT_TAGS);
const STAGE_TEXT_PATTERN = toTagPattern(WORKFLOW_STATUS_TAGS);
const RAW_MENTION_TEXT = "nech:p:";

export interface AgentReportAiRecord {
  readonly participantId: ParticipantId;
  readonly displayName: string;
  readonly kind: "agent" | "service" | "external_contact";
  readonly primaryProvider: string | null;
  readonly ownerParticipantId: ParticipantId | null;
  readonly ownerDisplayName: string | null;
}

export interface AgentReportConversationRecord {
  readonly conversationId: ConversationId;
  readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly channelSlug: string | null;
  readonly channelName: string | null;
  readonly archived: boolean;
}

export interface AgentReportMessageRecord extends AgentReportSummary {
  readonly messageId: MessageId;
  readonly postedAt: Date;
  readonly senderParticipantId: ParticipantId;
}

type TaggedReportMessageRecord = AgentReportMessageRecord & {
  readonly tag: ReportTag;
};

export interface AgentReportFactsRecord {
  readonly ai: AgentReportAiRecord;
  readonly conversation: AgentReportConversationRecord;
  readonly root: TaggedReportMessageRecord;
  readonly latestReport: TaggedReportMessageRecord;
  readonly latestStage: WorkflowStatusTag | null;
  readonly newest: AgentReportMessageRecord;
  readonly newestMentionsViewer: boolean;
}

export interface AgentReportFactsPage {
  readonly facts: readonly AgentReportFactsRecord[];
  readonly hasOlderReports: boolean;
}

interface StoredMessage {
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly rootMessageId: MessageId;
  readonly senderParticipantId: ParticipantId;
  readonly postedAt: Date;
  readonly sequence: bigint;
  readonly blocks: readonly unknown[] | null;
}

const MAX_BIGINT = 9_223_372_036_854_775_807n;

function toPgBigintArrayLiteral(values: readonly bigint[]): string {
  return `{${values.join(",")}}`;
}

export type StorageResult<T> = Result<T, StorageFailure>;

export function corrupt(what: string): { ok: false; error: StorageFailure } {
  return {
    ok: false,
    error: { _tag: "StorageUnavailable", reason: `corrupt ${what} row` },
  };
}

function parseStoredMessages(
  rows: readonly unknown[],
): StorageResult<readonly StoredMessage[]> {
  const parsed: StoredMessage[] = [];
  for (const row of rows) {
    if (
      !isRecord(row) ||
      typeof row.id !== "string" ||
      typeof row.conversation_id !== "string" ||
      typeof row.root_id !== "string" ||
      typeof row.sender_id !== "string" ||
      typeof row.posted_at_ms !== "number" ||
      typeof row.sequence_text !== "string" ||
      !/^[1-9]\d*$/.test(row.sequence_text) ||
      !(row.blocks === null || Array.isArray(row.blocks))
    )
      return corrupt("report message");
    const messageId = parseMessageId(row.id);
    const conversationId = parseConversationId(row.conversation_id);
    const rootMessageId = parseMessageId(row.root_id);
    const senderParticipantId = parseParticipantId(row.sender_id);
    if (
      !messageId.ok ||
      !conversationId.ok ||
      !rootMessageId.ok ||
      !senderParticipantId.ok
    )
      return corrupt("report message");
    parsed.push({
      messageId: messageId.value,
      conversationId: conversationId.value,
      rootMessageId: rootMessageId.value,
      senderParticipantId: senderParticipantId.value,
      postedAt: new Date(row.posted_at_ms),
      sequence: BigInt(row.sequence_text),
      blocks: row.blocks,
    });
  }
  return { ok: true, value: parsed };
}

const storedMessageColumns = sql.raw(`
  m.id::text as id,
  m.conversation_id::text as conversation_id,
  coalesce(m.thread_root_message_id, m.id)::text as root_id,
  m.sender_participant_id::text as sender_id,
  m.sequence::text as sequence_text,
  floor(extract(epoch from m.posted_at) * 1000)::float8 as posted_at_ms`);

async function loadReadableConversationsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  onlyId: ConversationId | undefined,
): Promise<
  StorageResult<ReadonlyMap<ConversationId, AgentReportConversationRecord>>
> {
  const rows = await tx
    .select({
      conversationId: conversations.id,
      kind: conversations.kind,
      channelSlug: channels.slug,
      channelName: channels.name,
      archivedAt: conversations.archivedAt,
    })
    .from(conversationMembers)
    .innerJoin(
      conversations,
      and(
        eq(conversations.workspaceId, conversationMembers.workspaceId),
        eq(conversations.id, conversationMembers.conversationId),
      ),
    )
    .leftJoin(
      channels,
      and(
        eq(channels.workspaceId, conversations.workspaceId),
        eq(channels.conversationId, conversations.id),
      ),
    )
    .where(
      and(
        eq(conversationMembers.workspaceId, principal.workspaceId),
        eq(conversationMembers.participantId, principal.participantId),
        isNull(conversationMembers.revokedAt),
        onlyId === undefined
          ? undefined
          : eq(conversationMembers.conversationId, onlyId),
      ),
    );
  const byId = new Map<ConversationId, AgentReportConversationRecord>();
  for (const row of rows) {
    const id = parseConversationId(row.conversationId);
    const { kind } = row;
    if (
      !id.ok ||
      !(
        kind === "public_channel" ||
        kind === "private_channel" ||
        kind === "dm" ||
        kind === "group_dm"
      )
    )
      return corrupt("report conversation");
    byId.set(id.value, {
      conversationId: id.value,
      kind,
      channelSlug: row.channelSlug,
      channelName: row.channelName,
      archived: row.archivedAt !== null,
    });
  }
  return { ok: true, value: byId };
}

async function loadAisInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<StorageResult<ReadonlyMap<ParticipantId, AgentReportAiRecord>>> {
  const owner = alias(participants, "report_owner");
  const provider = tx
    .selectDistinctOn([connections.participantId], {
      participantId: connections.participantId,
      provider: connections.provider,
    })
    .from(connections)
    .where(
      and(
        eq(connections.workspaceId, principal.workspaceId),
        eq(connections.status, "active"),
        isNull(connections.revokedAt),
      ),
    )
    .orderBy(
      asc(connections.participantId),
      desc(connections.createdAt),
      desc(connections.id),
    )
    .as("report_provider");
  const rows = await tx
    .select({
      participantId: participants.id,
      displayName: participants.displayName,
      kind: participants.kind,
      ownerParticipantId: participants.ownerParticipantId,
      ownerDisplayName: owner.displayName,
      primaryProvider: provider.provider,
    })
    .from(participants)
    .leftJoin(
      owner,
      and(
        eq(owner.workspaceId, participants.workspaceId),
        eq(owner.id, participants.ownerParticipantId),
      ),
    )
    .leftJoin(provider, eq(provider.participantId, participants.id))
    .where(
      and(
        eq(participants.workspaceId, principal.workspaceId),
        inArray(participants.kind, ["agent", "service", "external_contact"]),
      ),
    );
  const byId = new Map<ParticipantId, AgentReportAiRecord>();
  for (const row of rows) {
    const id = parseParticipantId(row.participantId);
    const ownerId =
      row.ownerParticipantId === null
        ? null
        : parseParticipantId(row.ownerParticipantId);
    const { kind } = row;
    if (
      !id.ok ||
      ownerId?.ok === false ||
      !(kind === "agent" || kind === "service" || kind === "external_contact")
    )
      return corrupt("report participant");
    const isGuest = kind === "external_contact";
    byId.set(id.value, {
      participantId: id.value,
      displayName: row.displayName,
      kind,
      primaryProvider: isGuest ? null : row.primaryProvider,
      ownerParticipantId: isGuest ? null : (ownerId?.value ?? null),
      ownerDisplayName: isGuest ? null : row.ownerDisplayName,
    });
  }
  return { ok: true, value: byId };
}

interface OpenConversation {
  readonly conversationId: ConversationId;
  readonly beforeSequence: bigint;
}

async function setSortedPlansInTx(
  tx: RlsTx,
  mode: "on" | "off",
): Promise<void> {
  await tx.execute(sql`select
    set_config('enable_sort', ${mode}, true),
    set_config('enable_bitmapscan', ${mode}, true)`);
}

async function loadRootsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationIds: readonly ConversationId[],
  senderIds: readonly ParticipantId[],
): Promise<
  StorageResult<{
    readonly roots: readonly StoredMessage[];
    readonly hasOlderRoots: boolean;
  }>
> {
  const roots: StoredMessage[] = [];
  let open: readonly OpenConversation[] =
    senderIds.length === 0
      ? []
      : conversationIds.map((conversationId) => ({
          conversationId,
          beforeSequence: MAX_BIGINT,
        }));
  await setSortedPlansInTx(tx, "off");
  while (open.length > 0 && roots.length < MAX_CHECKED_ROOTS) {
    const share = Math.ceil((MAX_CHECKED_ROOTS - roots.length) / open.length);
    const parsed = parseStoredMessages(
      await tx.execute(sql`
        select root.*
        from unnest(
          ${toPgUuidArrayLiteral(open.map((item) => item.conversationId))}::uuid[],
          ${toPgBigintArrayLiteral(open.map((item) => item.beforeSequence))}::bigint[]
        ) readable(id, before_sequence)
        cross join lateral (
          select ${storedMessageColumns},
            case when m.blocks::text ~ ${TAG_TEXT_PATTERN} then m.blocks end as blocks
          from public.messages m
          where m.workspace_id = ${principal.workspaceId}::uuid
            and m.conversation_id = readable.id
            and m.thread_root_message_id is null
            and m.sequence < readable.before_sequence
            and m.deleted_at is null
            and m.kind = 'message'
            and m.sender_participant_id = any(${toPgUuidArrayLiteral(senderIds)}::uuid[])
          order by m.thread_root_message_id desc nulls first, m.sequence desc
          limit ${share}
        ) root`),
    );
    if (!parsed.ok) return parsed;
    roots.push(...parsed.value);
    open = open.flatMap(({ conversationId }) => {
      const sequences = parsed.value
        .filter((root) => root.conversationId === conversationId)
        .map((root) => root.sequence);
      return sequences.length < share
        ? []
        : [
            {
              conversationId,
              beforeSequence: sequences.reduce((a, b) => (a < b ? a : b)),
            },
          ];
    });
  }
  await setSortedPlansInTx(tx, "on");
  return { ok: true, value: { roots, hasOlderRoots: open.length > 0 } };
}

async function loadRootsThatMentionViewerInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  senderIds: readonly ParticipantId[],
): Promise<StorageResult<readonly StoredMessage[]>> {
  if (senderIds.length === 0) return { ok: true, value: [] };
  return parseStoredMessages(
    await tx.execute(sql`
      with mentioned as materialized (
        select mm.conversation_id, mm.message_id
        from public.message_mentions mm
        where mm.workspace_id = ${principal.workspaceId}::uuid
          and mm.mentioned_participant_id = ${principal.participantId}::uuid
          and mm.created_at >= now() - interval '30 days'
        order by mm.created_at desc
        limit ${MAX_CHECKED_MENTIONS}
      ), thread as materialized (
        select distinct said.conversation_id, said.root_id
        from mentioned
        cross join lateral (
          select x.conversation_id,
            coalesce(x.thread_root_message_id, x.id) as root_id
          from public.messages x
          where x.workspace_id = ${principal.workspaceId}::uuid
            and x.conversation_id = mentioned.conversation_id
            and x.id = mentioned.message_id
          limit 1
        ) said
      )
      select root.*
      from thread
      cross join lateral (
        select ${storedMessageColumns},
          case when m.blocks::text ~ ${TAG_TEXT_PATTERN} then m.blocks end as blocks
        from public.messages m
        where m.workspace_id = ${principal.workspaceId}::uuid
          and m.conversation_id = thread.conversation_id
          and m.id = thread.root_id
          and m.deleted_at is null
          and m.kind = 'message'
          and m.sender_participant_id = any(${toPgUuidArrayLiteral(senderIds)}::uuid[])
        limit 1
      ) root`),
  );
}

async function loadNewestRepliesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  roots: readonly StoredMessage[],
): Promise<StorageResult<readonly StoredMessage[]>> {
  if (roots.length === 0) return { ok: true, value: [] };
  return parseStoredMessages(
    await tx.execute(sql`
      select reply.*
      from unnest(
        ${toPgUuidArrayLiteral(roots.map((root) => root.conversationId))}::uuid[],
        ${toPgUuidArrayLiteral(roots.map((root) => root.messageId))}::uuid[]
      ) root(conversation_id, id)
      cross join lateral (
        select ${storedMessageColumns}, m.blocks
        from public.messages m
        where m.workspace_id = ${principal.workspaceId}::uuid
          and m.conversation_id = root.conversation_id
          and m.thread_root_message_id = root.id
          and m.deleted_at is null
        order by m.sequence desc
        limit 1
      ) reply`),
  );
}

async function loadRepliesWithTagTextInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  newestReplies: readonly StoredMessage[],
  repliesPerRoot: number,
  matchesPerRoot: number,
  pattern: string,
): Promise<StorageResult<readonly StoredMessage[]>> {
  if (newestReplies.length === 0) return { ok: true, value: [] };
  return parseStoredMessages(
    await tx.execute(sql`
      select reply.*
      from unnest(
        ${toPgUuidArrayLiteral(newestReplies.map((reply) => reply.conversationId))}::uuid[],
        ${toPgUuidArrayLiteral(newestReplies.map((reply) => reply.rootMessageId))}::uuid[],
        ${toPgBigintArrayLiteral(newestReplies.map((reply) => reply.sequence))}::bigint[]
      ) newest(conversation_id, root_id, sequence)
      cross join lateral (
        select *
        from (
          select ${storedMessageColumns}, m.blocks
          from public.messages m
          where m.workspace_id = ${principal.workspaceId}::uuid
            and m.conversation_id = newest.conversation_id
            and m.thread_root_message_id = newest.root_id
            and m.sequence < newest.sequence
            and m.deleted_at is null
          order by m.sequence desc
          limit ${repliesPerRoot}
        ) recent
        where recent.blocks::text ~ ${pattern}
        limit ${matchesPerRoot}
      ) reply`),
  );
}

async function summarizeMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  stored: readonly StoredMessage[],
): Promise<StorageResult<ReadonlyMap<MessageId, AgentReportMessageRecord>>> {
  const mentions = await loadMentionsByMessageIdsInTx(
    tx,
    principal.workspaceId,
    stored
      .filter(({ blocks }) => JSON.stringify(blocks).includes(RAW_MENTION_TEXT))
      .map(({ messageId }) => messageId),
  );
  if (!mentions.ok) return mentions;
  return {
    ok: true,
    value: new Map(
      stored.map((message) => [
        message.messageId,
        {
          messageId: message.messageId,
          postedAt: message.postedAt,
          senderParticipantId: message.senderParticipantId,
          ...summarizeAgentReport({
            blocks: message.blocks ?? [],
            mentions: mentions.value.get(message.messageId) ?? [],
          }),
        },
      ]),
    ),
  };
}

function hasTag(
  message: AgentReportMessageRecord | undefined,
): message is TaggedReportMessageRecord {
  return message !== undefined && message.tag !== null;
}

function hasStage(
  message: AgentReportMessageRecord | undefined,
): message is AgentReportMessageRecord & { readonly tag: WorkflowStatusTag } {
  return hasTag(message) && message.tag !== "STEP";
}

async function findNewestTaggedInTx<Wanted extends AgentReportMessageRecord>(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  newestReplies: readonly StoredMessage[],
  repliesPerRoot: number,
  pattern: string,
  isWanted: (
    message: AgentReportMessageRecord | undefined,
  ) => message is Wanted,
): Promise<StorageResult<ReadonlyMap<MessageId, Wanted>>> {
  const found = new Map<MessageId, Wanted>();
  let unresolved = newestReplies;
  for (const matchesPerRoot of [1, repliesPerRoot]) {
    const tagged = await loadRepliesWithTagTextInTx(
      tx,
      principal,
      unresolved,
      repliesPerRoot,
      matchesPerRoot,
      pattern,
    );
    if (!tagged.ok) return tagged;
    const summaries = await summarizeMessagesInTx(tx, principal, tagged.value);
    if (!summaries.ok) return summaries;
    for (const reply of [...tagged.value].sort((a, b) =>
      a.sequence < b.sequence ? 1 : -1,
    )) {
      const summary = summaries.value.get(reply.messageId);
      if (isWanted(summary) && !found.has(reply.rootMessageId))
        found.set(reply.rootMessageId, summary);
    }
    const withTagText = new Set(
      tagged.value.map(({ rootMessageId }) => rootMessageId),
    );
    unresolved = unresolved.filter(
      ({ rootMessageId }) =>
        withTagText.has(rootMessageId) && !found.has(rootMessageId),
    );
  }
  return { ok: true, value: found };
}

async function loadMessagesThatMentionViewerInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  messageIds: readonly MessageId[],
): Promise<ReadonlySet<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await tx
    .select({ messageId: messageMentions.messageId })
    .from(messageMentions)
    .where(
      and(
        eq(messageMentions.workspaceId, principal.workspaceId),
        eq(messageMentions.mentionedParticipantId, principal.participantId),
        inArray(messageMentions.messageId, [...messageIds]),
      ),
    );
  return new Set(rows.map(({ messageId }) => messageId));
}

export interface HomePlaces {
  readonly conversations: ReadonlyMap<
    ConversationId,
    AgentReportConversationRecord
  >;
  readonly ais: ReadonlyMap<ParticipantId, AgentReportAiRecord>;
}

export async function loadHomePlacesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  onlyConversationId?: ConversationId,
): Promise<StorageResult<HomePlaces>> {
  const conversations = await loadReadableConversationsInTx(
    tx,
    principal,
    onlyConversationId,
  );
  if (!conversations.ok) return conversations;
  const ais = await loadAisInTx(tx, principal);
  if (!ais.ok) return ais;
  return {
    ok: true,
    value: { conversations: conversations.value, ais: ais.value },
  };
}

export async function listAgentReportFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  audience: "mine" | "all",
  places: HomePlaces,
): Promise<Result<AgentReportFactsPage, MessageQueryFailure | StorageFailure>> {
  await tx.execute(sql`set local statement_timeout = '5s'`);
  const scopeRows = await tx.execute(
    sql`select private.has_scope('messages:read') as can_read`,
  );
  const scope = scopeRows[0];
  if (
    !principal.scopes.includes("messages:read") ||
    !isRecord(scope) ||
    scope.can_read !== true
  )
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };

  const { conversations: readable, ais } = places;
  const isMine = (ai: AgentReportAiRecord) =>
    ai.ownerParticipantId === principal.participantId;
  const everyAi = [...ais.values()];
  const listed = await loadRootsInTx(
    tx,
    principal,
    [...readable.keys()],
    everyAi
      .filter((ai) => audience === "all" || isMine(ai))
      .map((ai) => ai.participantId),
  );
  if (!listed.ok) return listed;
  const mentioning =
    audience === "all"
      ? { ok: true as const, value: [] }
      : await loadRootsThatMentionViewerInTx(
          tx,
          principal,
          everyAi.filter((ai) => !isMine(ai)).map((ai) => ai.participantId),
        );
  if (!mentioning.ok) return mentioning;

  const candidates = [...listed.value.roots, ...mentioning.value].filter(
    ({ blocks }) => blocks !== null,
  );
  const rootSummaries = await summarizeMessagesInTx(tx, principal, candidates);
  if (!rootSummaries.ok) return rootSummaries;
  const roots = candidates.filter((root) =>
    hasTag(rootSummaries.value.get(root.messageId)),
  );

  const newestReplies = await loadNewestRepliesInTx(tx, principal, roots);
  if (!newestReplies.ok) return newestReplies;
  const replySummaries = await summarizeMessagesInTx(
    tx,
    principal,
    newestReplies.value,
  );
  if (!replySummaries.ok) return replySummaries;
  const newestReplyByRoot = new Map(
    newestReplies.value.map((reply) => [
      reply.rootMessageId,
      replySummaries.value.get(reply.messageId),
    ]),
  );

  const untagged = newestReplies.value.filter(
    (reply) => !hasTag(replySummaries.value.get(reply.messageId)),
  );
  const olderTagged = await findNewestTaggedInTx(
    tx,
    principal,
    untagged,
    Math.min(
      MAX_CHECKED_REPLIES_PER_ROOT,
      Math.ceil(MAX_CHECKED_REPLIES / Math.max(1, untagged.length)),
    ),
    TAG_TEXT_PATTERN,
    hasTag,
  );
  if (!olderTagged.ok) return olderTagged;
  const latestReportOf = (
    root: TaggedReportMessageRecord,
  ): TaggedReportMessageRecord => {
    const newest = newestReplyByRoot.get(root.messageId);
    return hasTag(newest)
      ? newest
      : (olderTagged.value.get(root.messageId) ?? root);
  };
  const olderStages = await findNewestTaggedInTx(
    tx,
    principal,
    newestReplies.value.filter(({ rootMessageId }) => {
      const root = rootSummaries.value.get(rootMessageId);
      return hasTag(root) && latestReportOf(root).tag === "STEP";
    }),
    MAX_CHECKED_REPLIES_PER_ROOT,
    STAGE_TEXT_PATTERN,
    hasStage,
  );
  if (!olderStages.ok) return olderStages;

  const mentionsViewer = await loadMessagesThatMentionViewerInTx(
    tx,
    principal,
    roots.map(
      (root) =>
        newestReplyByRoot.get(root.messageId)?.messageId ?? root.messageId,
    ),
  );

  const facts: AgentReportFactsRecord[] = [];
  for (const stored of roots) {
    const root = rootSummaries.value.get(stored.messageId);
    const conversation = readable.get(stored.conversationId);
    const ai = ais.get(stored.senderParticipantId);
    if (!hasTag(root) || conversation === undefined || ai === undefined)
      return corrupt("report root");
    const newest = newestReplyByRoot.get(stored.messageId) ?? root;
    const latestReport = latestReportOf(root);
    const latestStage = [
      latestReport,
      olderStages.value.get(stored.messageId),
      root,
    ].find(hasStage);
    facts.push({
      ai,
      conversation,
      root,
      latestReport,
      latestStage: latestStage?.tag ?? null,
      newest,
      newestMentionsViewer: mentionsViewer.has(newest.messageId),
    });
  }
  return {
    ok: true,
    value: { facts, hasOlderReports: listed.value.hasOlderRoots },
  };
}

export async function listAgentReportFacts(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  audience: "mine" | "all",
) {
  return withRlsTransaction(
    rlsDb,
    principal,
    async (tx) => {
      const places = await loadHomePlacesInTx(tx, principal);
      return places.ok
        ? listAgentReportFactsInTx(tx, principal, audience, places.value)
        : places;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
