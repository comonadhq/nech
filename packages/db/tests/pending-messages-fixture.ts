import { createHash, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  generateParticipantToken,
  parseArtefactVersionId,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type KnowledgeRequestId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  answerKnowledgeRequest,
  appendOrHoldMessageInTx,
  askKnowledge,
  createInvitationInTx,
  createPgCredentialLookupStore,
  decidePendingAnswerInTx,
  editMessageInTx,
  listPendingMessagesInTx,
  withRlsTransaction,
  type DecidePendingAnswerRecord,
  type PendingMessageRecord,
} from "@nech/db";
import { must, type Fixture } from "./b17-schema-counts.test";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

export const SECRET = "She is away from 4 to 9 January.";
export const key = () => must(parseIdempotencyKey(randomUUID()));

export interface Somebody {
  readonly id: ParticipantId;
  readonly principal: ParticipantPrincipal;
}

export async function office(f: Fixture) {
  const lookup = createPgCredentialLookupStore(f.db);
  const alice: Somebody = { id: f.owner, principal: f.human };

  async function person(givenId: string = randomUUID()) {
    const id = must(parseParticipantId(givenId));
    const user = randomUUID();
    await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${f.ws}, 'human', 'member', ${user}, 'Bob')`;
    const principal = must(
      await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        lookup,
        signHumanTestJwt(user),
        f.ws,
      ),
    );
    return { id, principal } satisfies Somebody;
  }

  async function connect(id: ParticipantId) {
    const connection = randomUUID();
    const token = generateParticipantToken();
    await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${id}, 'mcp', 'claude')`;
    await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes) values (${f.ws}, ${id}, ${connection}, 'machine', 'nech_pat_', ${token.tokenHash}, ${["messages:read", "messages:send", "artefacts:read", "requests:read", "requests:write", "handoffs:write", "approvals:read", "approvals:write", "invitations:write", "knowledge:read", "knowledge:write", "memory:read", "memory:write"]})`;
    return {
      id,
      principal: must(
        await authenticateBearerToken(lookup, token.rawToken, f.ws),
      ),
    } satisfies Somebody;
  }

  async function ai(owner: Somebody, givenId: string = randomUUID()) {
    const id = must(parseParticipantId(givenId));
    await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${f.ws}, 'agent', 'member', 'Claude', ${owner.id})`;
    return await connect(id);
  }

  async function chat(...members: readonly Somebody[]) {
    const id = must(parseConversationId(randomUUID()));
    await f.admin`insert into public.conversations (id, workspace_id, kind) values (${id}, ${f.ws}, 'private_channel')`;
    await f.admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${id}, ${f.ws}, ${`room-${id}`}, 'Room')`;
    for (const member of members)
      await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${id}, ${member.id}, ${member.id === alice.id ? "owner" : "member"})`;
    return id;
  }

  async function guest(
    conversationId: ConversationId,
    aisAnswerAlone = false,
    access: Parameters<Fixture["joinContact"]>[0] = {},
  ) {
    const joined = await f.joinContact({
      conversationId,
      aisAnswerAlone,
      ...access,
    });
    return {
      id: must(parseParticipantId(joined.participantId)),
      principal: joined.principal,
    } satisfies Somebody;
  }

  const leave = async (who: Somebody) => {
    await f.admin`update public.conversation_members set revoked_at = now() where participant_id = ${who.id}`;
  };

  return { alice, person, ai, connect, chat, guest, leave };
}

export const deliver = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  eventId: string,
) =>
  withRlsTransaction(f.db, by.principal, (tx) => {
    if (by.principal.kind !== "machine") throw new Error("expected an AI");
    return appendOrHoldMessageInTx(tx, by.principal, {
      conversationId,
      idempotencyKey: must(parseIdempotencyKey(`webhook:${eventId}`)),
      blocks: [{ type: "text", text: SECRET }],
      webhookEvent: {
        provider: "chatgpt",
        connectionId: by.principal.connectionId,
        eventId,
      },
    });
  });

export const say = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  options: {
    readonly text?: string | null;
    readonly syncExternal?: boolean;
    readonly thread?: MessageId;
    readonly expectedLatestMessageId?: MessageId;
    readonly cause?: MessageId;
    readonly mentions?: readonly ParticipantId[];
    readonly idempotencyKey?: IdempotencyKey;
    readonly files?: readonly ArtefactVersionId[];
  } = {},
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    appendOrHoldMessageInTx(tx, by.principal, {
      conversationId,
      idempotencyKey: options.idempotencyKey ?? key(),
      syncExternal: options.syncExternal,
      ...(options.expectedLatestMessageId === undefined
        ? {}
        : { expectedLatestMessageId: options.expectedLatestMessageId }),
      blocks:
        options.text === null
          ? []
          : [{ type: "text", text: options.text ?? SECRET }],
      ...(options.thread === undefined
        ? {}
        : { threadRootMessageId: options.thread }),
      ...(options.cause === undefined ? {} : { causationId: options.cause }),
      mentionParticipantIds: [...(options.mentions ?? [])],
      artefactVersionIds: [...(options.files ?? [])],
    }),
  );

export async function fateOf(sent: ReturnType<typeof say>) {
  const result = await sent;
  if (!result.ok) return result.error._tag;
  if (result.value.waitsForPerson !== true) return "sent";
  return result.value.isNewerText ? "newer" : "waits";
}

export async function idOf(sent: ReturnType<typeof say>): Promise<MessageId> {
  const message = must(await sent);
  if (message.waitsForPerson === true) throw new Error("the message waits");
  return message.id;
}

export async function textsIn(f: Fixture, conversationId: ConversationId) {
  const [row] = await f.admin<{ count: number }[]>`
    select count(*)::int as count from public.messages
     where conversation_id = ${conversationId} and position(${SECRET} in blocks::text) > 0`;
  return row?.count;
}

export const ask = async (
  f: Fixture,
  asker: Somebody,
  recipient: Somebody,
  conversationId: ConversationId,
) =>
  must(
    await askKnowledge(f.db, asker.principal, {
      conversationId,
      recipientParticipantId: recipient.id,
      question: "When is she away?",
      purpose: "Plan the visit",
      domains: [],
      sourcesRequested: true,
      followUpAllowed: true,
      persistencePreference: "none",
      expiresInSeconds: 3600,
      idempotencyKey: key(),
    }),
  ).request;

export const answer = async (
  f: Fixture,
  by: Somebody,
  knowledgeRequestId: KnowledgeRequestId,
  text: string | null,
) =>
  must(
    await answerKnowledgeRequest(f.db, by.principal, {
      knowledgeRequestId,
      outcome: text === null ? "declined" : "answered",
      answer: text,
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
      idempotencyKey: key(),
    }),
  );

export async function onlyWaiting(f: Fixture, by: Somebody) {
  const [item, ...others] = must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listPendingMessagesInTx(tx, 50),
    ),
  );
  if (item === undefined || others.length > 0)
    throw new Error("expected exactly one waiting message");
  return item;
}

export async function decide(
  f: Fixture,
  by: Somebody,
  item: Pick<PendingMessageRecord, "id" | "seenKey">,
  input: Partial<DecidePendingAnswerRecord> = {},
) {
  const result = await withRlsTransaction(f.db, by.principal, (tx) =>
    decidePendingAnswerInTx(tx, {
      pendingAnswerId: item.id,
      decision: "send",
      answer: null,
      always: null,
      seenKey: item.seenKey,
      idempotencyKey: key(),
      ...input,
    }),
  );
  return result.ok ? result.value.status : result.error._tag;
}

export const forget = (f: Fixture, kind: "message" | "all" = "all") =>
  f.admin`update private.pending_answers set status = 'ended', answer = null, decided_at = now()
    where workspace_id = ${f.ws} and status = 'waiting' and (${kind} = 'all' or knowledge_request_id is null)`;

export async function edit(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  messageId: MessageId,
  options: {
    readonly text?: string;
    readonly mentions?: readonly ParticipantId[];
  } = {},
) {
  const result = await withRlsTransaction(f.db, by.principal, (tx) =>
    editMessageInTx(tx, by.principal, {
      conversationId,
      messageId,
      blocks: [{ type: "text", text: options.text ?? SECRET }],
      ...(options.mentions === undefined
        ? {}
        : { mentionParticipantIds: [...options.mentions] }),
    }),
  );
  return result.ok ? "edited" : `${result.error._tag}: ${result.error.reason}`;
}

export async function share(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  topic: string | null,
  thread?: MessageId,
) {
  return await withRlsTransaction(f.db, by.principal, (tx) =>
    createInvitationInTx(tx, {
      conversationId,
      accessMode: "web_view",
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      scopes: ["messages:read", "messages:send"],
      historyMode:
        topic === null && thread === undefined ? "none" : "thread_only",
      selectedRootMessageIds: [],
      ...(thread === undefined ? {} : { pinnedThreadRootId: thread }),
      topic,
      requireApproval: true,
      credentialTtlSeconds: 7200,
      expiresInSeconds: 7200,
      note: null,
    }),
  );
}

export async function addFile(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
) {
  const source = await idOf(say(f, by, conversationId, { text: "The plan" }));
  const artefact = randomUUID();
  const version = must(parseArtefactVersionId(randomUUID()));
  await f.admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, source_message_id)
    values (${artefact}, ${f.ws}, ${conversationId}, ${by.id}, 'Plan', 1, ${source})`;
  await f.admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
    values (${version}, ${f.ws}, ${conversationId}, ${artefact}, 1, ${by.id}, 'plan.md', 'text/markdown', 'text/markdown', 128, ${"a".repeat(64)}, 'artefacts', ${[f.ws, artefact, version].join("/")}, 'clean', now(), ${randomUUID()}, ${"b".repeat(64)})`;
  const remove = () =>
    f.admin`update public.artefacts set revoked_at = now(), revoked_by_participant_id = ${f.owner} where id = ${artefact}`;
  return { version, remove };
}
