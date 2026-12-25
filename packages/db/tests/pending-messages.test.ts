import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  generateParticipantToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  answerKnowledgeRequest,
  appendOrHoldMessageInTx,
  askKnowledge,
  createDirectMessageInTx,
  createPgCredentialLookupStore,
  decidePendingMessageInTx,
  editMessageInTx,
  listPendingMessagesInTx,
  withRlsTransaction,
  type DecidePendingAnswerRecord,
  type PendingMessageRecord,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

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
    await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes) values (${f.ws}, ${id}, ${connection}, 'machine', 'nech_pat_', ${token.tokenHash}, ${["messages:read", "messages:send", "knowledge:read", "knowledge:write"]})`;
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

  async function guest(conversationId: ConversationId) {
    const joined = await f.joinContact({ conversationId });
    return {
      id: must(parseParticipantId(joined.participantId)),
      principal: joined.principal,
    } satisfies Somebody;
  }

  return { alice, person, ai, chat, guest };
}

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
  item: PendingMessageRecord,
  input: Partial<DecidePendingAnswerRecord> = {},
) {
  const result = await withRlsTransaction(f.db, by.principal, (tx) =>
    decidePendingMessageInTx(tx, {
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

const forget = (f: Fixture) =>
  f.admin`update private.pending_answers set status = 'ended', answer = null, decided_at = now() where workspace_id = ${f.ws} and status = 'waiting'`;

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

test("[control:pending-message-once] a retry and a second text store nothing new, and the person learns of the newer text", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const claude = await ai(alice);
    const room = await chat(alice, claude);
    const dana = await guest(room);
    await idOf(say(f, dana, room, { text: "When is she away?" }));
    const idempotencyKey = key();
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
    expect(await fateOf(say(f, claude, room, { text: "In January." }))).toBe(
      "newer",
    );
    expect([...(await newer())]).toEqual([{ count: 1, newer: 1 }]);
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
      const { request } = must(
        await askKnowledge(f.db, bob.principal, {
          conversationId,
          recipientParticipantId: claude.id,
          question: "When is she away?",
          purpose: "Plan the visit",
          domains: [],
          sourcesRequested: true,
          followUpAllowed: true,
          persistencePreference: "none",
          expiresInSeconds: 3600,
          idempotencyKey: key(),
        }),
      );
      must(
        await answerKnowledgeRequest(f.db, claude.principal, {
          knowledgeRequestId: request.id,
          outcome: "declined",
          answer: null,
          note: null,
          sources: [],
          uncertainties: [],
          asOfAt: null,
          idempotencyKey: key(),
        }),
      );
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
    expect(await fateOf(say(f, claude, room))).toBe("waits");
    expect(
      await decide(f, alice, await onlyWaiting(f, alice), { always: "chat" }),
    ).toBe("sent");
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
