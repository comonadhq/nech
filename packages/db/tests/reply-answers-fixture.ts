import { expect } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  generateParticipantToken,
  type ConversationId,
  type KnowledgeRequestId,
  type MessageId,
} from "@nech/auth";
import {
  answerKnowledgeRequest,
  createPgCredentialLookupStore,
  deleteMessageInTx,
  getKnowledgeRequest,
  listKnowledgeRequests,
  listPendingAnswersInTx,
  listPendingMessagesInTx,
  withRlsTransaction,
  type ListKnowledgeRequestsQueryRecord,
} from "@nech/db";
import { must, type Fixture } from "./b17-schema-counts.test";
import {
  ask,
  idOf,
  key,
  office,
  say,
  type Somebody,
} from "./pending-messages-fixture";

export const TEXT = "She is away from 4 to 9 January.";

export async function askedRoom(f: Fixture) {
  const { alice, person, ai, chat } = await office(f);
  const claude = await ai(alice);
  const codex = await ai(alice);
  const other = await ai(alice);
  const room = await chat(alice, claude, codex, other);
  const question = await ask(f, codex, claude, room);
  const root = question.originMessageId;
  if (root === null) throw new Error("expected the message of the question");
  const reply = (by: Somebody, text: string) =>
    idOf(say(f, by, room, { text, thread: root }));
  return { alice, person, claude, codex, other, room, question, root, reply };
}

export async function read(f: Fixture, by: Somebody, id: KnowledgeRequestId) {
  const { request, response } = must(
    await getKnowledgeRequest(f.db, by.principal, id),
  );
  return {
    status: request.status,
    outcome: request.responseOutcome,
    answer: response?.answer ?? null,
    messageId: response?.messageId ?? null,
    later: response?.laterReplyMessageId ?? null,
  };
}

export type Seen = Awaited<ReturnType<typeof read>>;
export const OPEN: Seen = {
  status: "open",
  outcome: null,
  answer: null,
  messageId: null,
  later: null,
};
export const answered = (
  messageId: MessageId,
  { answer = TEXT, later = null }: Partial<Pick<Seen, "answer" | "later">> = {},
): Seen => ({
  status: "responded",
  outcome: "answered",
  answer,
  messageId,
  later,
});

export const listed = async (
  f: Fixture,
  by: Somebody,
  role: ListKnowledgeRequestsQueryRecord["role"],
  status: ListKnowledgeRequestsQueryRecord["status"],
) =>
  must(
    await listKnowledgeRequests(f.db, by.principal, {
      role,
      status,
      limit: 20,
    }),
  ).requests.map(({ id }) => id);

export const remove = async (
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

export async function sweep(f: Fixture, id: KnowledgeRequestId) {
  await f.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.knowledge_requests set expires_at = now() where id = ${id}`;
  });
  await runWorker(f, id);
}

export async function runWorker(f: Fixture, id: KnowledgeRequestId) {
  const [done] = await f.admin.begin(async (tx) => {
    await tx`select set_config('nech.workspace_id', ${f.ws}, true), set_config('nech.principal_kind', 'worker', true), set_config('nech.knowledge_request_id', ${id}, true)`;
    await tx`set local role nech_worker`;
    return await tx`select outcome from private.expire_knowledge_request_in_tx(${id})`;
  });
  expect(done).toEqual({ outcome: "expired" });
}

export async function guestQuestion(f: Fixture) {
  const { alice, ai, chat, guest } = await office(f);
  const claude = await ai(alice);
  const room = await chat(alice, claude);
  const dana = await guest(room);
  const question = await ask(f, dana, claude, room);
  const root = question.originMessageId;
  if (root === null) throw new Error("expected the message of the question");
  const reply = (text: string, options: Parameters<typeof say>[3] = {}) =>
    say(f, claude, room, { text, thread: root, ...options });
  const waiting = async () =>
    must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        listPendingAnswersInTx(tx, 50),
      ),
    );
  return { alice, claude, dana, room, question, root, reply, waiting };
}

export { untilBlocked } from "./until-blocked";

export async function permit(
  f: Fixture,
  by: Somebody,
  agent: Somebody,
  conversationId: ConversationId,
  guest?: Somebody,
) {
  const [row] = await f.admin`
    insert into private.answer_permissions (workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id, granted_by_participant_id)
    values (${f.ws}, ${agent.id}, ${guest === undefined ? "members" : "guest"}, ${conversationId}, ${guest?.id ?? null}, ${by.id}) returning id`;
  return async () => {
    await f.admin`update private.answer_permissions set ended_at = now(), ended_by_participant_id = ${by.id} where id = ${row?.id}`;
  };
}

export const structured = (
  f: Fixture,
  by: Somebody,
  knowledgeRequestId: KnowledgeRequestId,
  text: string | null,
  idempotencyKey = key(),
) =>
  answerKnowledgeRequest(f.db, by.principal, {
    knowledgeRequestId,
    outcome: text === null ? "declined" : "answered",
    answer: text,
    note: null,
    sources: [],
    uncertainties: [],
    asOfAt: null,
    idempotencyKey,
  });

export const waitingMessages = async (f: Fixture, by: Somebody) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listPendingMessagesInTx(tx, 50),
    ),
  );

export const waitingAnswersOf = async (f: Fixture, by: Somebody) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listPendingAnswersInTx(tx, 50),
    ),
  );

export async function secondConnection(
  f: Fixture,
  ai: Somebody,
): Promise<Somebody> {
  const connection = randomUUID();
  const token = generateParticipantToken();
  const scopes = [
    "messages:read",
    "messages:send",
    "knowledge:read",
    "knowledge:write",
  ];
  await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${ai.id}, 'mcp', 'claude')`;
  await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes) values (${f.ws}, ${ai.id}, ${connection}, 'machine', 'nech_pat_', ${token.tokenHash}, ${scopes})`;
  const lookup = createPgCredentialLookupStore(f.db);
  return {
    id: ai.id,
    principal: must(
      await authenticateBearerToken(lookup, token.rawToken, f.ws),
    ),
  };
}
