import type { ConversationId, KnowledgeRequestId, MessageId } from "@nech/auth";
import {
  answerKnowledgeRequest,
  askKnowledge,
  deleteMessageInTx,
  listMemoriesInTx,
  listPendingAnswersInTx,
  transitionMemoryInTx,
  withRlsTransaction,
  type ListMemoriesDbQuery,
  type MemoryActionDb,
  type MemoryDbRecord,
} from "@nech/db";
import { must, type Fixture } from "./b17-schema-counts.test";
import {
  idOf,
  key,
  office,
  say,
  type Somebody,
} from "./pending-messages-fixture";

export const QUESTION = "When do the 40 chairs arrive?";
export const ANSWER = "The chairs arrive on 6 February.";

interface Asked {
  readonly question?: string;
  readonly text?: string;
  readonly outcome?: "answered" | "partial" | "unknown";
  readonly wish?: "none" | "thread";
  readonly source?: MessageId | null;
  readonly sources?: readonly (MessageId | null)[];
  readonly url?: string;
  readonly note?: string;
  readonly uncertainties?: readonly string[];
}

const toSources = (messageIds: readonly (MessageId | null)[]) =>
  messageIds.flatMap((messageId) =>
    messageId === null ? [] : [{ kind: "message" as const, messageId }],
  );

export async function askAndAnswer(
  f: Fixture,
  asker: Somebody,
  asked: Somebody,
  conversationId: ConversationId,
  options: Asked = {},
) {
  const { request } = must(
    await askKnowledge(f.db, asker.principal, {
      conversationId,
      recipientParticipantId: asked.id,
      question: options.question ?? QUESTION,
      purpose: "Plan the lorry",
      domains: [],
      sourcesRequested: true,
      followUpAllowed: true,
      persistencePreference: options.wish ?? "thread",
      expiresInSeconds: 3600,
      idempotencyKey: key(),
    }),
  );
  const outcome = options.outcome ?? "answered";
  const answered = must(
    await answerKnowledgeRequest(f.db, asked.principal, {
      knowledgeRequestId: request.id,
      outcome,
      answer: outcome === "unknown" ? null : (options.text ?? ANSWER),
      note: options.note ?? null,
      sources: [
        ...toSources(options.sources ?? [options.source ?? null]),
        ...(options.url === undefined
          ? []
          : [{ kind: "url" as const, url: options.url }]),
      ],
      uncertainties: options.uncertainties ?? [],
      asOfAt: null,
      idempotencyKey: key(),
    }),
  );
  const messageId =
    answered._tag === "Answered" ? answered.value.messageId : null;
  return { request, messageId };
}

export const factsFor = async (
  f: Fixture,
  reader: Somebody,
  statuses: ListMemoriesDbQuery["filters"]["statuses"] = ["active"],
): Promise<readonly MemoryDbRecord[]> =>
  must(
    await withRlsTransaction(f.db, reader.principal, (tx) =>
      listMemoriesInTx(tx, reader.principal, {
        includeFact: true,
        filters: {
          scope: null,
          conversationId: null,
          kinds: null,
          statuses,
          tags: null,
          knowledgeDomains: null,
        },
        cursor: null,
        limit: 50,
      }),
    ),
  ).records;

export async function onlyFact(f: Fixture, reader: Somebody) {
  const [fact, ...others] = await factsFor(f, reader);
  if (fact === undefined || others.length > 0)
    throw new Error(`expected one fact, got ${others.length + 1}`);
  return fact;
}

export async function change(
  f: Fixture,
  by: Somebody,
  fact: MemoryDbRecord,
  action: MemoryActionDb,
  options: {
    readonly text?: string | null;
    readonly title?: string;
    readonly summary?: string;
    readonly resolution?: "kept" | "updated";
    readonly related?: MemoryDbRecord;
    readonly reason?: string;
    readonly claim?: string;
    readonly note?: string;
    readonly replacedVersion?: number;
    readonly tags?: readonly string[];
    readonly sources?: readonly MessageId[];
    readonly questions?: readonly KnowledgeRequestId[];
  } = {},
) {
  const isUpdate = action === "update" || options.resolution === "updated";
  const result = await withRlsTransaction(f.db, by.principal, (tx) =>
    transitionMemoryInTx(tx, by.principal, {
      memoryId: fact.id,
      action,
      expectedVersion: fact.currentVersion,
      title: isUpdate ? (options.title ?? fact.content.title) : null,
      summary: options.summary ?? null,
      body: isUpdate && options.text !== null ? (options.text ?? ANSWER) : null,
      tags: isUpdate ? (options.tags ?? []) : null,
      knowledgeDomains: isUpdate ? [] : null,
      sources:
        options.sources === undefined && options.questions === undefined
          ? null
          : [
              ...toSources(options.sources ?? []),
              ...(options.questions ?? []).map((knowledgeRequestId) => ({
                kind: "knowledge_request" as const,
                knowledgeRequestId,
              })),
            ],
      relatedMemoryId: options.related?.id ?? null,
      resolution: action === "resolve" ? (options.resolution ?? "kept") : null,
      reason:
        action === "dispute"
          ? (options.reason ?? "The mail says 9 February")
          : null,
      claim: options.claim ?? null,
      note: options.note ?? null,
      idempotencyKey: key(),
      expectedReplacedVersion: options.replacedVersion ?? null,
    }),
  );
  return result.ok ? result.value.record.status : result.error._tag;
}

export const confirm = async (
  f: Fixture,
  by: Somebody,
  fact: MemoryDbRecord,
) => {
  const status = await change(f, by, fact, "confirm");
  return status === "active" ? "confirmed" : status;
};

export const waitingAnswers = async (f: Fixture, by: Somebody) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listPendingAnswersInTx(tx, 50),
    ),
  );

export const letTimePass = (f: Fixture) =>
  f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.memory_records set ends_at = now() where workspace_id = ${f.ws} and ends_at is not null`;
  });

export const removeMessage = async (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  messageId: MessageId,
) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      deleteMessageInTx(tx, by.principal, { conversationId, messageId }),
    ),
  );

export async function redactAnswer(
  f: Fixture,
  by: Somebody,
  messageId: MessageId | null,
) {
  const [done] = await f.tenant(
    async (tx) =>
      await tx`select outcome from private.redact_correlated_message_in_tx(${messageId}, 'personal_data')`,
    by.principal,
  );
  return done?.outcome;
}

export async function officeWithRoom(f: Fixture) {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person();
  const claude = await ai(alice);
  const codex = await ai(alice);
  const room = await chat(alice, bob, claude, codex);
  const mail = (text = "Mail of Acme") => idOf(say(f, alice, room, { text }));
  return { alice, bob, claude, codex, room, mail, chat, person, ai, guest };
}

export async function factBy(f: Fixture, author: Somebody) {
  const mine = (await factsFor(f, author, ["active", "disputed"])).filter(
    ({ fact }) => fact?.answerMessageId !== null,
  );
  const [{ id } = { id: null }] = await f.admin<{ readonly id: string }[]>`
    select v.memory_id as id from public.memory_versions v
      join public.memory_records r on r.id = v.memory_id and r.status in ('active', 'disputed')
     where v.workspace_id = ${f.ws} and v.version = 1 and v.author_participant_id = ${author.id}
     order by v.created_at desc limit 1`;
  const found = mine.find((fact) => fact.id === id);
  if (found === undefined) throw new Error("expected a fact of this author");
  return found;
}
