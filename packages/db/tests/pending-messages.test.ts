import { expect, test } from "bun:test";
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
  appendMessage,
  appendOrHoldMessageInTx,
  askKnowledge,
  createDirectMessageInTx,
  createInvitationInTx,
  createPgCredentialLookupStore,
  createRlsDb,
  decidePendingAnswerInTx,
  editMessageInTx,
  endDuePendingMessagesForWorker,
  listPendingAnswersInTx,
  listPendingMessagesInTx,
  parseRealtimeNotification,
  requestApprovalInTx,
  withApprovalTransaction,
  withRlsTransaction,
  type DecidePendingAnswerRecord,
  type PendingMessageRecord,
} from "@nech/db";
import { TOPIC_WAITS_REFUSAL } from "../src/access-refusal";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
  WORKER_RUNTIME_URL,
} from "./test-env";

const SECRET = "She is away from 4 to 9 January.";
const key = () => must(parseIdempotencyKey(randomUUID()));

interface Somebody {
  readonly id: ParticipantId;
  readonly principal: ParticipantPrincipal;
}

async function office(f: Fixture) {
  const lookup = createPgCredentialLookupStore(f.db);
  const alice: Somebody = { id: f.owner, principal: f.human };

  async function person() {
    const id = must(parseParticipantId(randomUUID()));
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

  async function ai(owner: Somebody) {
    const id = must(parseParticipantId(randomUUID()));
    const connection = randomUUID();
    const token = generateParticipantToken();
    await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${f.ws}, 'agent', 'member', 'Claude', ${owner.id})`;
    await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${id}, 'mcp', 'claude')`;
    await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes) values (${f.ws}, ${id}, ${connection}, 'machine', 'nech_pat_', ${token.tokenHash}, ${["messages:read", "messages:send", "artefacts:read", "requests:read", "requests:write", "approvals:read", "approvals:write", "invitations:write", "knowledge:read", "knowledge:write"]})`;
    return {
      id,
      principal: must(
        await authenticateBearerToken(lookup, token.rawToken, f.ws),
      ),
    } satisfies Somebody;
  }

  async function chat(...members: readonly Somebody[]) {
    const id = must(parseConversationId(randomUUID()));
    await f.admin`insert into public.conversations (id, workspace_id, kind) values (${id}, ${f.ws}, 'private_channel')`;
    await f.admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${id}, ${f.ws}, ${`room-${id}`}, 'Room')`;
    for (const member of members)
      await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${id}, ${member.id}, ${member.id === alice.id ? "owner" : "member"})`;
    return id;
  }

  async function guest(conversationId: ConversationId, aisAnswerAlone = false) {
    const joined = await f.joinContact({ conversationId, aisAnswerAlone });
    return {
      id: must(parseParticipantId(joined.participantId)),
      principal: joined.principal,
    } satisfies Somebody;
  }

  return { alice, person, ai, chat, guest };
}

const deliver = (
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

const say = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  options: {
    readonly text?: string;
    readonly thread?: MessageId;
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
      blocks: [{ type: "text", text: options.text ?? SECRET }],
      ...(options.thread === undefined
        ? {}
        : { threadRootMessageId: options.thread }),
      ...(options.cause === undefined ? {} : { causationId: options.cause }),
      mentionParticipantIds: [...(options.mentions ?? [])],
      artefactVersionIds: [...(options.files ?? [])],
    }),
  );

async function fateOf(sent: ReturnType<typeof say>) {
  const result = await sent;
  if (!result.ok) return result.error._tag;
  if (result.value.waitsForPerson !== true) return "sent";
  return result.value.isNewerText ? "newer" : "waits";
}

async function idOf(sent: ReturnType<typeof say>): Promise<MessageId> {
  const message = must(await sent);
  if (message.waitsForPerson === true) throw new Error("the message waits");
  return message.id;
}

async function textsIn(f: Fixture, conversationId: ConversationId) {
  const [row] = await f.admin<{ count: number }[]>`
    select count(*)::int as count from public.messages
     where conversation_id = ${conversationId} and position(${SECRET} in blocks::text) > 0`;
  return row?.count;
}

const ask = async (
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

const answer = async (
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

async function onlyWaiting(f: Fixture, by: Somebody) {
  const [item, ...others] = must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listPendingMessagesInTx(tx, 50),
    ),
  );
  if (item === undefined || others.length > 0)
    throw new Error("expected exactly one waiting message");
  return item;
}

async function decide(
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

const forget = (f: Fixture, kind: "message" | "all" = "all") =>
  f.admin`update private.pending_answers set status = 'ended', answer = null, decided_at = now()
    where workspace_id = ${f.ws} and status = 'waiting' and (${kind} = 'all' or knowledge_request_id is null)`;

test("[control:pending-message-waits] each of the four forms of a reply to a guest waits, and other messages go out", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const inside = await chat(alice, bob, claude);
    const dana = await guest(room);
    const first = await idOf(say(f, dana, room, { text: "When is she away?" }));
    const between = () => idOf(say(f, bob, room, { text: "One moment" }));
    await between();

    expect(await fateOf(say(f, claude, room, { cause: first }))).toBe("waits");
    await forget(f);
    expect(await fateOf(say(f, claude, room, { thread: first }))).toBe("waits");
    await forget(f);
    expect(await fateOf(say(f, claude, room, { mentions: [dana.id] }))).toBe(
      "waits",
    );
    await forget(f);
    await idOf(say(f, dana, room, { text: "Any news?" }));
    expect(await fateOf(say(f, claude, room))).toBe("waits");
    expect(await textsIn(f, room)).toBe(0);
    await forget(f);

    const topic = await between();
    expect(await fateOf(say(f, claude, room, { text: "Report" }))).toBe("sent");
    expect(
      await fateOf(say(f, claude, room, { text: "Plan", thread: topic })),
    ).toBe("sent");
    expect(await fateOf(say(f, claude, inside, { mentions: [bob.id] }))).toBe(
      "sent",
    );
    expect(await fateOf(say(f, bob, room, { mentions: [dana.id] }))).toBe(
      "sent",
    );
  }));

test("[control:pending-message-hidden-root] a reply waits also when the guest can read it but not the first message of its thread", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const [request] = await f.tenant(
      async (tx) =>
        await tx<{ readonly request_id: string }[]>`
        select request_id from private.create_request_in_tx(${room}, ${claude.id}, 'Review', 'Review this change', '{}', false, 3600, null, null, ${randomUUID()})`,
      alice.principal,
    );
    if (request === undefined) throw new Error("expected a request");
    const question = await ask(f, codex, claude, room);
    const dana = await guest(room);
    const { approvalId } = must(
      await withApprovalTransaction(f.db, claude.principal, (tx) =>
        requestApprovalInTx(tx, {
          action: "publish",
          parametersSha256: createHash("sha256").update("{}").digest("hex"),
          parameters: {},
          conversationId: room,
          requiredApproverParticipantId: alice.id,
          requestId: request.request_id,
          reason: "Publish",
          consequences: "Public release",
          idempotencyKey: randomUUID(),
          expiresInSeconds: null,
        }),
      ),
    );
    const [approval] = await f.admin<{ readonly id: MessageId }[]>`
      select id from public.messages where approval_id = ${approvalId}`;
    if (approval === undefined) throw new Error("expected an Approval message");
    const readsRoot = await f.tenant(
      async (tx) =>
        await tx`select id from public.messages where id = ${approval.id}`,
      dana.principal,
    );
    expect([...readsRoot]).toEqual([]);
    expect(
      await fateOf(
        say(f, claude, room, { thread: approval.id, mentions: [dana.id] }),
      ),
    ).toBe("waits");
    expect((await onlyWaiting(f, alice)).readerParticipantIds).toEqual([
      dana.id,
    ]);
    if (question.originMessageId === null) throw new Error("no question");
    expect(
      await fateOf(say(f, codex, room, { thread: question.originMessageId })),
    ).toBe("sent");
  }));

test("[control:pending-message-share-notice] the notice of a link that an AI makes goes out, and its own first message does not", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    await f.admin`update public.conversation_members set role = 'owner' where conversation_id = ${room} and participant_id = ${claude.id}`;
    const dana = await guest(room);
    const share = (topic: string | null) =>
      withRlsTransaction(f.db, claude.principal, (tx) =>
        createInvitationInTx(tx, {
          conversationId: room,
          accessMode: "web_view",
          tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
          scopes: ["messages:read", "messages:send"],
          historyMode: topic === null ? "none" : "thread_only",
          selectedRootMessageIds: [],
          topic,
          requireApproval: true,
          credentialTtlSeconds: 7200,
          expiresInSeconds: 7200,
          note: null,
        }),
      );
    await idOf(say(f, dana, room, { text: "When is she away?" }));
    const refused = await share(SECRET);
    expect(refused.ok ? "ok" : refused.error).toEqual({
      _tag: "Forbidden",
      reason: TOPIC_WAITS_REFUSAL,
    });
    expect(await textsIn(f, room)).toBe(0);
    const { invitationId } = must(await share(null));
    const notices = await f.admin`
      select id from public.messages where conversation_id = ${room} and idempotency_key = ${`share-notice:${invitationId}`}`;
    expect(notices).toHaveLength(1);
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.messages set idempotency_key = ${randomUUID()} where idempotency_key = ${`share-notice:${invitationId}`}`;
    });
    await idOf(say(f, dana, room, { text: "Any news?" }));
    const idempotencyKey = must(
      parseIdempotencyKey(`share-notice:${invitationId}`),
    );
    expect(await fateOf(say(f, claude, room, { idempotencyKey }))).toBe(
      "waits",
    );
    expect(await textsIn(f, room)).toBe(0);
  }));

test("[control:pending-message-old-api] an API of the last release gets a refusal, and nothing goes out or is stored", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const old = await appendMessage(f.db, claude.principal, {
      conversationId: room,
      idempotencyKey: key(),
      blocks: [{ type: "text", text: SECRET }],
      mentionParticipantIds: [dana.id],
    });
    expect(old.ok).toBe(false);
    expect(await textsIn(f, room)).toBe(0);
    const stored = await f.admin`
      select id from private.pending_answers where workspace_id = ${f.ws}`;
    expect([...stored]).toEqual([]);
  }));

test("[control:pending-message-once] a retry and a second text store nothing new, and the person learns of the newer text", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "When is she away?" }));
    const heardEvents: string[] = [];
    const listening = await f.admin.listen("nech_realtime", (raw) => {
      if (raw.includes(f.ws) && raw.includes("pending_message"))
        heardEvents.push(raw);
    });
    const idempotencyKey = key();
    expect(
      await Promise.all(
        [1, 2, 3].map(() => fateOf(say(f, claude, room, { idempotencyKey }))),
      ),
    ).toEqual(["waits", "waits", "waits"]);
    expect(await fateOf(say(f, claude, room, { idempotencyKey }))).toBe(
      "waits",
    );
    expect(await fateOf(say(f, claude, room, { idempotencyKey }))).toBe(
      "waits",
    );
    expect(
      await fateOf(say(f, claude, room, { idempotencyKey, text: "Else" })),
    ).toBe("IdempotencyConflict");
    const newer = () =>
      f.admin<{ count: number; newer: number }[]>`
        select count(*)::int as count, count(newer_text_at)::int as newer from private.pending_answers where workspace_id = ${f.ws}`;
    expect([...(await newer())]).toEqual([{ count: 1, newer: 0 }]);
    const heard = heardEvents.map((raw) =>
      must(parseRealtimeNotification(raw)),
    );
    expect(heard).toEqual([
      { t: "pending_message.updated", w: f.ws, p: alice.id },
    ]);
    expect(await fateOf(say(f, claude, room, { text: "In January." }))).toBe(
      "newer",
    );
    expect([...(await newer())]).toEqual([{ count: 1, newer: 1 }]);
    await listening.unlisten();
  }));

test("[control:pending-message-after-no] after a question with no answer, each message to the asker waits, also when they write again", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const direct = must(
      await withRlsTransaction(f.db, bob.principal, (tx) =>
        createDirectMessageInTx(tx, bob.principal, {
          participantIds: [claude.id],
        }),
      ),
    ).conversationId;
    expect(await fateOf(say(f, claude, direct, { text: "Hello" }))).toBe(
      "sent",
    );
    for (const conversationId of [direct, room]) {
      const question = await ask(f, bob, claude, conversationId);
      await answer(f, claude, question.id, null);
      const reply = () =>
        fateOf(say(f, claude, conversationId, { mentions: [bob.id] }));
      expect(await reply()).toBe("waits");
      await forget(f);
      await idOf(say(f, bob, conversationId, { text: "Any news?" }));
      expect(await reply()).toBe("waits");
      await forget(f);
    }
    expect(await fateOf(say(f, claude, room, { text: "Report" }))).toBe("sent");
    expect(await fateOf(say(f, claude, room, { mentions: [alice.id] }))).toBe(
      "sent",
    );
  }));

test("[control:pending-message-decide] a person sends, changes or refuses a waiting message one time", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const cases = [
      [{}, "sent", SECRET],
      [{ answer: "Ask her on Monday." }, "changed", "Ask her on Monday."],
      [{ decision: "refuse" }, "refused", null],
    ] as const;
    for (const [input, status, text] of cases) {
      const thread = await idOf(
        say(f, dana, room, { text: "When is she away?" }),
      );
      const idempotencyKey = key();
      const reply = () =>
        fateOf(
          say(f, claude, room, {
            thread,
            mentions: [dana.id],
            idempotencyKey,
          }),
        );
      expect(await reply()).toBe("waits");
      const item = await onlyWaiting(f, alice);
      expect([item.askerText, item.answer, item.askerSide]).toEqual([
        "When is she away?",
        SECRET,
        "outside",
      ]);
      expect(await decide(f, bob, item)).toBe("KnowledgeRequestUnavailable");
      const press = key();
      expect(
        await Promise.all([
          decide(f, alice, item, { ...input, idempotencyKey: press }),
          decide(f, alice, item, { ...input, idempotencyKey: press }),
        ]),
      ).toEqual([status, status]);
      expect(await decide(f, alice, item)).toBe("InvalidTransition");
      const replies = await f.admin<
        { readonly text: string; readonly mentions: number }[]
      >`
        select m.blocks -> 0 ->> 'text' as text,
            (select count(*)::int from public.message_mentions mm where mm.message_id = m.id) as mentions
          from public.messages m where m.thread_root_message_id = ${thread}`;
      expect([...replies]).toEqual(
        text === null ? [] : [{ text, mentions: 1 }],
      );
      expect(await reply()).toBe(status === "refused" ? "Forbidden" : "sent");
      if (status === "refused")
        expect(await fateOf(say(f, claude, room, { thread }))).toBe(
          "Forbidden",
        );
    }
  }));

test("[control:pending-message-always] one yes for this guest lets the AI answer, and a new guest makes it wait again", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const dana = await guest(room);
    const asks = () => idOf(say(f, dana, room, { text: "When is she away?" }));
    await asks();
    const idempotencyKey = key();
    const once = () => fateOf(say(f, claude, room, { idempotencyKey }));
    expect(await once()).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), { always: "chat" }),
    ).toBe("sent");
    expect(await once()).toBe("sent");
    expect(await textsIn(f, room)).toBe(1);
    await asks();
    expect(await fateOf(say(f, claude, room))).toBe("sent");
    await asks();
    expect(await fateOf(say(f, codex, room))).toBe("waits");
    await forget(f);
    await guest(room);
    await asks();
    expect(await fateOf(say(f, claude, room))).toBe("waits");
  }));

test("[control:pending-message-edit] an edit cannot put a new text before a guest", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const report = await idOf(say(f, claude, room, { text: "Report" }));
    await idOf(say(f, dana, room, { text: "When is she away?" }));
    await fateOf(say(f, claude, room, { text: "Ask her." }));
    const item = await onlyWaiting(f, alice);
    expect(await decide(f, alice, item)).toBe("sent");
    const edit = async (messageId: MessageId) => {
      const result = await withRlsTransaction(f.db, claude.principal, (tx) =>
        editMessageInTx(tx, claude.principal, {
          conversationId: room,
          messageId,
          blocks: [{ type: "text", text: SECRET }],
        }),
      );
      return result.ok ? "edited" : result.error._tag;
    };
    const [sent] = await f.admin<{ readonly id: MessageId }[]>`
      select id from public.messages where conversation_id = ${room} and position('Ask her.' in blocks::text) > 0`;
    if (sent === undefined) throw new Error("expected the reply");
    expect(await edit(sent.id)).toBe("Forbidden");
    expect(await edit(report)).toBe("edited");
  }));

test("[control:pending-message-files] a file waits with its message, and a message whose file is gone cannot go out", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(bob);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const source = await idOf(say(f, claude, room, { text: "The plan" }));
    const artefact = randomUUID();
    const version = must(parseArtefactVersionId(randomUUID()));
    await f.admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, source_message_id)
      values (${artefact}, ${f.ws}, ${room}, ${claude.id}, 'Plan', 1, ${source})`;
    await f.admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
      values (${version}, ${f.ws}, ${room}, ${artefact}, 1, ${claude.id}, 'plan.md', 'text/markdown', 'text/markdown', 128, ${"a".repeat(64)}, 'artefacts', ${[f.ws, artefact, version].join("/")}, 'clean', now(), ${randomUUID()}, ${"b".repeat(64)})`;
    const send = () =>
      fateOf(say(f, claude, room, { mentions: [dana.id], files: [version] }));
    const filesSent = async () => {
      const [row] = await f.admin<{ readonly count: number }[]>`
        select count(*)::int as count from public.messages
         where conversation_id = ${room} and position(${version} in blocks::text) > 0`;
      return row?.count;
    };

    expect(await send()).toBe("waits");
    const first = await onlyWaiting(f, bob);
    expect(first.filenames).toEqual(["plan.md"]);
    expect(await filesSent()).toBe(0);
    expect(await decide(f, bob, first)).toBe("sent");
    expect(await filesSent()).toBe(1);

    expect(await send()).toBe("waits");
    await f.admin`update public.artefacts set revoked_at = now(), revoked_by_participant_id = ${alice.id} where id = ${artefact}`;
    const second = await onlyWaiting(f, bob);
    expect(second.blockedBy).toBe("file_gone");
    expect(await decide(f, bob, second)).toBe("Conflict");
    expect(await decide(f, bob, second, { decision: "refuse" })).toBe(
      "refused",
    );
    expect(await filesSent()).toBe(1);
  }));

test("[control:pending-message-refused] a refused text stays refused for this guest, also with a later permission", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const reply = (text: string) =>
      fateOf(say(f, claude, room, { text, mentions: [dana.id] }));
    expect(await reply(SECRET)).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    ).toBe("refused");
    expect(await reply(SECRET)).toBe("Forbidden");
    expect(await reply("Ask her on Monday.")).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), { always: "chat" }),
    ).toBe("sent");
    expect(await reply("She is back on Tuesday.")).toBe("sent");
    expect(await reply(` ${SECRET}\n`)).toBe("Forbidden");
    await idOf(say(f, alice, room, { text: "Hello" }));
    expect(await fateOf(say(f, claude, room))).toBe("Forbidden");
    expect(await textsIn(f, room)).toBe(0);
  }));

test("[control:pending-message-open-question] a guest with an open question gets the answer through its own way, and a refused answer does not come back as a message", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    const question = await ask(f, dana, claude, room);
    const reasonOf = async (sent: ReturnType<typeof say>) => {
      const result = await sent;
      return result.ok ? "ok" : result.error.reason;
    };
    const named = () => reasonOf(say(f, claude, room, { mentions: [dana.id] }));
    expect(await named()).toContain("answer_knowledge_request");
    await answer(f, claude, question.id, SECRET);
    expect(await named()).toContain("waits for your person");
    expect(await reasonOf(say(f, claude, room))).toContain(
      "waits for your person",
    );
    expect(await fateOf(say(f, claude, room, { text: "Report" }))).toBe(
      "waits",
    );
    await forget(f, "message");
    const [held] = must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        listPendingAnswersInTx(tx, 50),
      ),
    );
    if (held === undefined) throw new Error("expected a waiting answer");
    expect(await decide(f, alice, held, { decision: "refuse" })).toBe(
      "refused",
    );
    expect(await reasonOf(say(f, claude, room))).toContain(
      "your person did not send this text",
    );
    expect(await textsIn(f, room)).toBe(0);
  }));

test("[control:pending-message-own-question] a refused answer that a guest can read does not go out as a message to the own person", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const codex = await ai(alice);
    const room = await chat(alice, claude, codex);
    const dana = await guest(room);
    const reply = () => fateOf(say(f, claude, room, { mentions: [codex.id] }));
    const never = await ask(f, codex, claude, room);
    await answer(f, claude, never.id, null);
    expect(await reply()).toBe("sent");
    const held = await ask(f, codex, claude, room);
    await answer(f, claude, held.id, SECRET);
    await answer(f, claude, held.id, null);
    expect(await reply()).toBe("waits");
    const item = await onlyWaiting(f, alice);
    expect([item.askerSide, item.readerParticipantIds]).toEqual([
      "mine",
      [dana.id],
    ]);
  }));

test("[control:pending-message-ends] a waiting message ends after seven days and when its AI gets a new person", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const dana = await guest(room);
    const idempotencyKey = key();
    const reply = () =>
      fateOf(say(f, claude, room, { mentions: [dana.id], idempotencyKey }));
    const rows = async () => [
      ...(await f.admin`
        select status, answer from private.pending_answers
         where workspace_id = ${f.ws} order by created_at`),
    ];
    const ended = { status: "ended", answer: null };
    const waiting = { status: "waiting", answer: SECRET };

    expect(await reply()).toBe("waits");
    const [life] = await f.admin<{ readonly days: number }[]>`
      select extract(day from expires_at - created_at)::int as days
        from private.pending_answers where workspace_id = ${f.ws}`;
    expect(life?.days).toBe(7);
    const late = await onlyWaiting(f, alice);
    await f.admin`update private.pending_answers set expires_at = now() where workspace_id = ${f.ws}`;
    expect(await decide(f, alice, late)).toBe("InvalidTransition");
    expect(await reply()).toBe("waits");
    expect(await rows()).toEqual([ended, waiting]);

    await f.admin`update private.pending_answers set expires_at = now() where workspace_id = ${f.ws} and status = 'waiting'`;
    const workerDb = createRlsDb({
      connectionString: WORKER_RUNTIME_URL,
      max: 1,
    });
    const [due] = await f.admin<{ readonly count: number }[]>`
      select count(*)::int as count from private.pending_answers
       where status = 'waiting' and knowledge_request_id is null and expires_at <= now()`;
    expect(must(await endDuePendingMessagesForWorker(workerDb, 500))).toBe(
      due?.count ?? 0,
    );
    await workerDb.close();
    expect(await rows()).toEqual([ended, ended]);

    expect(await reply()).toBe("waits");
    await f.admin`update public.participants set owner_participant_id = ${bob.id} where id = ${claude.id}`;
    expect(await rows()).toEqual([ended, ended, ended]);
    expect(
      must(
        await withRlsTransaction(f.db, bob.principal, (tx) =>
          listPendingMessagesInTx(tx, 50),
        ),
      ),
    ).toEqual([]);
  }));

test("[control:pending-message-share] a link can let the AIs of the person who shares answer this one guest alone", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await office(f);
    const bob = await person();
    const claude = await ai(alice);
    const gemini = await ai(bob);
    const room = await chat(alice, bob, claude, gemini);
    const reply = (by: Somebody, to: Somebody) =>
      fateOf(say(f, by, room, { mentions: [to.id] }));

    const dana = await guest(room, true);
    expect(await reply(claude, dana)).toBe("sent");
    expect(await reply(gemini, dana)).toBe("waits");
    const late = await ai(alice);
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${room}, ${late.id}, 'member')`;
    expect(await reply(late, dana)).toBe("waits");
    const erik = await guest(room);
    expect(await reply(claude, erik)).toBe("waits");
    const granted = await f.admin`
      select agent_participant_id, guest_participant_id, granted_by_participant_id
        from private.answer_permissions where workspace_id = ${f.ws}`;
    expect([...granted]).toEqual([
      {
        agent_participant_id: claude.id,
        guest_participant_id: dana.id,
        granted_by_participant_id: alice.id,
      },
    ]);
  }));

test("[control:pending-message-webhook] the text of an AI that comes through a webhook waits too, and goes out one time", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const chatgpt = await ai(alice);
    const room = await chat(alice, chatgpt);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "When is she away?" }));
    const eventId = randomUUID();
    const send = () => deliver(f, chatgpt, room, eventId);
    expect(await fateOf(send())).toBe("waits");
    expect(must(await send())).toMatchObject({ replayed: true });
    expect(await textsIn(f, room)).toBe(0);
    expect(await decide(f, alice, await onlyWaiting(f, alice))).toBe("sent");
    expect(must(await send())).toMatchObject({ replayed: true });
    expect(await textsIn(f, room)).toBe(1);
  }));
