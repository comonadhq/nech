import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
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
  type KnowledgeRequestId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  adminUpdateParticipantProfile,
  answerKnowledgeRequest,
  appendOrHoldMessageInTx,
  askKnowledge,
  cancelKnowledgeRequest,
  createDirectMessageInTx,
  createPgCredentialLookupStore,
  decidePendingAnswerInTx,
  editMessageInTx,
  endAnswerPermissionInTx,
  getKnowledgeRequest,
  listAnswerPermissionsInTx,
  listPendingAnswersInTx,
  revokeAgentParticipantInTx,
  withRlsTransaction,
  type DecidePendingAnswerRecord,
  type KnowledgeOutcomeRecord,
  type KnowledgeStatusRecord,
  type KnowledgeSourceInputRecord,
  type PendingAnswerRecord,
} from "@nech/db";
import { fixture, must, type Fixture } from "./b17-schema-counts.test";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

const SECRET = "She is away from 4 to 9 January.";
const key = () => must(parseIdempotencyKey(randomUUID()));

interface Somebody {
  readonly id: ParticipantId;
  readonly principal: ParticipantPrincipal;
}

interface SeenAnswer {
  readonly status: KnowledgeStatusRecord;
  readonly outcome: KnowledgeOutcomeRecord | null;
  readonly answer: string | null;
}

async function circle(f: Fixture) {
  const lookup = createPgCredentialLookupStore(f.db);
  const alice: Somebody = { id: f.owner, principal: f.human };

  async function person(role: "admin" | "member" = "member") {
    const id = must(parseParticipantId(randomUUID()));
    const user = randomUUID();
    await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${f.ws}, 'human', ${role}, ${user}, 'Bob')`;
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

  async function ai(
    owner: Somebody | null,
    kind: "agent" | "service" = "agent",
  ) {
    const id = must(parseParticipantId(randomUUID()));
    await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${f.ws}, ${kind}, 'member', 'Claude', null)`;
    await f.admin`update public.participants set owner_participant_id = ${owner?.id ?? null} where id = ${id}`;
    return await connect(id);
  }

  async function connect(id: ParticipantId) {
    const connection = randomUUID();
    const token = generateParticipantToken();
    await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${id}, 'mcp', 'claude')`;
    await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes) values (${f.ws}, ${id}, ${connection}, 'machine', 'nech_pat_', ${token.tokenHash}, ${["messages:read", "messages:send", "artefacts:read", "knowledge:read", "knowledge:write"]})`;
    const principal = must(
      await authenticateBearerToken(lookup, token.rawToken, f.ws),
    );
    return { id, principal } satisfies Somebody;
  }

  async function join(chat: ConversationId, ...members: readonly Somebody[]) {
    for (const { id } of members)
      await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${chat}, ${id}, 'member')`;
  }

  async function chat(...members: readonly Somebody[]) {
    const id = must(parseConversationId(randomUUID()));
    await f.admin`insert into public.conversations (id, workspace_id, kind) values (${id}, ${f.ws}, 'private_channel')`;
    await f.admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${id}, ${f.ws}, ${`room-${id}`}, 'Room')`;
    await join(id, ...members);
    await f.admin`update public.conversation_members set role = 'owner' where conversation_id = ${id} and participant_id = ${alice.id}`;
    return id;
  }

  async function guest(
    chatId: ConversationId,
    access: Parameters<Fixture["joinContact"]>[0] = {},
  ) {
    const joined = await f.joinContact({ conversationId: chatId, ...access });
    return {
      id: must(parseParticipantId(joined.participantId)),
      principal: joined.principal,
    } satisfies Somebody;
  }

  return { alice, person, ai, connect, chat, join, guest };
}

async function ask(
  f: Fixture,
  asker: Somebody,
  asked: Somebody,
  conversationId: ConversationId,
) {
  const { request } = must(
    await askKnowledge(f.db, asker.principal, {
      conversationId,
      recipientParticipantId: asked.id,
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
  if (request.originMessageId === null) throw new Error("no origin message");
  return { id: request.id, origin: request.originMessageId };
}

async function answer(
  f: Fixture,
  by: Somebody,
  knowledgeRequestId: KnowledgeRequestId,
  options: {
    readonly text?: string;
    readonly outcome?: KnowledgeOutcomeRecord;
    readonly sources?: readonly KnowledgeSourceInputRecord[];
    readonly asOfAt?: Date;
    readonly idempotencyKey?: ReturnType<typeof key>;
  } = {},
) {
  const outcome = options.outcome ?? "answered";
  const result = await answerKnowledgeRequest(f.db, by.principal, {
    knowledgeRequestId,
    outcome,
    answer:
      outcome === "answered" || outcome === "partial"
        ? (options.text ?? SECRET)
        : null,
    note: null,
    sources: options.sources ?? [],
    uncertainties: [],
    asOfAt: options.asOfAt ?? null,
    idempotencyKey: options.idempotencyKey ?? key(),
  });
  return result.ok ? result.value._tag : result.error._tag;
}

async function decisionOnReplay(
  f: Fixture,
  by: Somebody,
  knowledgeRequestId: KnowledgeRequestId,
  idempotencyKey: ReturnType<typeof key>,
) {
  const receipt = must(
    await answerKnowledgeRequest(f.db, by.principal, {
      knowledgeRequestId,
      outcome: "answered",
      answer: SECRET,
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
      idempotencyKey,
    }),
  );
  if (receipt._tag !== "Answered") throw new Error(receipt._tag);
  return [receipt.value.replayed, receipt.value.personDecision];
}

const waiting = async (f: Fixture, by: Somebody) =>
  must(
    await withRlsTransaction(f.db, by.principal, (tx) =>
      listPendingAnswersInTx(tx, 50),
    ),
  );

async function onlyWaiting(
  f: Fixture,
  by: Somebody,
): Promise<PendingAnswerRecord> {
  const [item, ...others] = await waiting(f, by);
  if (item === undefined || others.length > 0)
    throw new Error("expected exactly one waiting answer");
  return item;
}

const decide = (
  f: Fixture,
  by: Somebody,
  item: PendingAnswerRecord,
  input: Partial<DecidePendingAnswerRecord> = {},
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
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

const giveTo = (
  f: Fixture,
  by: Somebody,
  agent: Somebody,
  owner: Somebody | null,
) =>
  adminUpdateParticipantProfile(f.db, by.principal, {
    participantId: agent.id,
    setHandle: false,
    handle: null,
    setDescription: false,
    description: null,
    setCapabilities: false,
    capabilities: null,
    setKnowledgeDomains: false,
    knowledgeDomains: null,
    expectedRevision: null,
    setOwnerParticipantId: true,
    ownerParticipantId: owner?.id ?? null,
  });

async function placeOf(f: Fixture, id: KnowledgeRequestId) {
  const [question] = await f.admin<
    { readonly status: string; readonly since: Date | null }[]
  >`
    select status, waiting_for_person_since as since from public.knowledge_requests where id = ${id}`;
  if (question === undefined) throw new Error("no question");
  const answers = await f.admin<
    { readonly status: string; readonly answer: string | null }[]
  >`
    select status, answer from private.pending_answers where knowledge_request_id = ${id} order by created_at`;
  return { ...question, answers: [...answers] };
}

const tagOf = (
  result:
    | { readonly ok: true; readonly value: { readonly status: string } }
    | { readonly ok: false; readonly error: { readonly _tag: string } },
) => (result.ok ? result.value.status : result.error._tag);

async function answerSeenBy(
  f: Fixture,
  reader: Somebody,
  id: KnowledgeRequestId,
): Promise<SeenAnswer> {
  const { request, response } = must(
    await getKnowledgeRequest(f.db, reader.principal, id),
  );
  return {
    status: request.status,
    outcome: response?.outcome ?? null,
    answer: response?.answer ?? null,
  };
}

async function messagesWith(f: Fixture, chat: ConversationId, text: string) {
  const [row] = await f.admin<{ count: number }[]>`
    select count(*)::int as count from public.messages
     where conversation_id = ${chat} and position(${text} in blocks::text) > 0`;
  return row?.count;
}

const say = (
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  place: {
    readonly thread?: MessageId;
    readonly cause?: MessageId;
    readonly mentions?: readonly ParticipantId[];
    readonly text?: string;
  } = {},
) =>
  withRlsTransaction(f.db, by.principal, (tx) =>
    appendOrHoldMessageInTx(tx, by.principal, {
      conversationId,
      idempotencyKey: key(),
      blocks: [{ type: "text", text: place.text ?? SECRET }],
      ...(place.thread === undefined
        ? {}
        : { threadRootMessageId: place.thread }),
      ...(place.cause === undefined ? {} : { causationId: place.cause }),
      mentionParticipantIds: [...(place.mentions ?? [])],
    }),
  );

function posted(result: Awaited<ReturnType<typeof say>>) {
  const message = must(result);
  if (message.waitsForPerson === true) throw new Error("the message waits");
  return message;
}

const OPEN: SeenAnswer = { status: "open", outcome: null, answer: null };

test("[control:pending-answer-waits] an answer waits for each kind of outsider and goes out at once inside the circle", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const muse = await ai(bob);
    const nobodys = await ai(null);
    const robot = await ai(alice, "service");
    const inside = await chat(alice, bob, claude, codex, muse, nobodys, robot);
    const shared = await chat(alice, bob, claude, codex, robot);
    const visitor = await guest(shared);

    const cases = [
      ["own person", alice, claude, inside, "Answered"],
      ["own AI", codex, claude, inside, "Answered"],
      ["colleague", bob, claude, inside, "WaitsForPerson"],
      ["AI of a colleague", muse, claude, inside, "WaitsForPerson"],
      ["AI with no person", nobodys, claude, inside, "WaitsForPerson"],
      ["asked AI has no person", alice, nobodys, inside, "WaitsForPerson"],
      ["service inside the company", bob, robot, inside, "Answered"],
      ["guest", visitor, claude, shared, "WaitsForPerson"],
      ["own AI where a guest reads", codex, claude, shared, "WaitsForPerson"],
      ["service where a guest reads", bob, robot, shared, "WaitsForPerson"],
      ["person answers a colleague", bob, alice, inside, "Answered"],
      ["person answers a guest", visitor, alice, shared, "Answered"],
      ["guest answers", alice, visitor, shared, "Answered"],
    ] as const;
    for (const [name, asker, asked, place, expected] of cases) {
      const question = await ask(f, asker, asked, place);
      expect([name, await answer(f, asked, question.id)]).toEqual([
        name,
        expected,
      ]);
      expect([name, await answerSeenBy(f, asker, question.id)]).toEqual([
        name,
        expected === "Answered"
          ? { status: "responded", outcome: "answered", answer: SECRET }
          : OPEN,
      ]);
    }

    const blocked = await ask(f, visitor, claude, shared);
    await f.admin`update public.contacts set status = 'blocked', blocked_at = now(), blocked_by_participant_id = ${alice.id} where participant_id = ${visitor.id}`;
    expect(await answer(f, claude, blocked.id)).toBe("WaitsForPerson");
    await f.admin`update public.contacts set status = 'active', blocked_at = null, blocked_by_participant_id = null where participant_id = ${visitor.id}`;

    for (const outcome of ["unknown", "restricted", "declined"] as const) {
      const question = await ask(f, visitor, claude, shared);
      expect(await answer(f, claude, question.id, { outcome })).toBe(
        "Answered",
      );
    }
  }));

test("[control:pending-answer-private] a waiting text is in no message, in no read of others, and a retry stores it one time", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const question = await ask(f, bob, claude, room);
    const idempotencyKey = key();
    for (let attempt = 0; attempt < 2; attempt += 1)
      expect(await answer(f, claude, question.id, { idempotencyKey })).toBe(
        "WaitsForPerson",
      );
    expect(
      await answer(f, claude, question.id, { idempotencyKey, text: "Other" }),
    ).toBe("IdempotencyConflict");
    expect(await answer(f, claude, question.id)).toBe("InvalidTransition");
    expect(await messagesWith(f, room, SECRET)).toBe(0);
    for (const reader of [alice, bob, claude])
      expect(await answerSeenBy(f, reader, question.id)).toEqual(OPEN);
    expect((await onlyWaiting(f, alice)).answer).toBe(SECRET);
    await expect(
      f.tenant((tx) => tx`select answer from private.pending_answers`),
    ).rejects.toThrow("permission denied");
  }));

test("[control:pending-answer-person] only the person of the AI reads and decides", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await circle(f);
    const bob = await person();
    const boss = await person("admin");
    const claude = await ai(bob);
    const codex = await ai(bob);
    const room = await chat(alice, bob, boss, claude, codex);
    const visitor = await guest(room);
    const question = await ask(f, visitor, claude, room);
    expect(await answer(f, claude, question.id)).toBe("WaitsForPerson");
    const item = await onlyWaiting(f, bob);
    for (const other of [alice, boss, claude, codex, visitor]) {
      expect(await waiting(f, other)).toEqual([]);
      expect(["Forbidden", "KnowledgeRequestUnavailable"]).toContain(
        tagOf(await decide(f, other, item)),
      );
    }
    expect(await answerSeenBy(f, visitor, question.id)).toEqual(OPEN);
    expect(tagOf(await decide(f, bob, item))).toBe("sent");
    expect(await answerSeenBy(f, visitor, question.id)).toEqual({
      status: "responded",
      outcome: "answered",
      answer: SECRET,
    });
  }));

test("[control:pending-answer-once] a person sends, changes or refuses one time, and the text leaves the waiting place", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const cases = [
      [{}, "sent", "answered", SECRET],
      [
        { answer: " Ask her on Monday. " },
        "changed",
        "answered",
        "Ask her on Monday.",
      ],
      [{ decision: "refuse" }, "refused", "restricted", null],
    ] as const;
    for (const [input, status, outcome, text] of cases) {
      const question = await ask(f, bob, claude, room);
      await answer(f, claude, question.id);
      const item = await onlyWaiting(f, alice);
      const idempotencyKey = key();
      const presses = await Promise.all([
        decide(f, alice, item, { ...input, idempotencyKey }),
        decide(f, alice, item, { ...input, idempotencyKey }),
      ]);
      expect(presses.map(tagOf)).toEqual([status, status]);
      expect(
        presses.flatMap((press) => (press.ok ? [press.value.replayed] : [])),
      ).toContain(true);
      expect(tagOf(await decide(f, alice, item, input))).toBe(
        "InvalidTransition",
      );
      expect(
        tagOf(await decide(f, alice, item, { answer: "New", idempotencyKey })),
      ).toBe("IdempotencyConflict");
      expect(await answerSeenBy(f, bob, question.id)).toEqual({
        status: "responded",
        outcome,
        answer: text,
      });
      const { response } = must(
        await getKnowledgeRequest(f.db, bob.principal, question.id),
      );
      expect(response?.personDecision).toEqual({
        decision: status,
        displayName: "Ada",
      });
      const rows = await f.admin`
        select status, answer, sources from private.pending_answers where knowledge_request_id = ${question.id}`;
      expect([...rows]).toEqual([{ status, answer: null, sources: [] }]);
    }
    expect(await messagesWith(f, room, SECRET)).toBe(1);
  }));

test("[control:pending-answer-readers] a guest who comes later makes the press stale", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id);
    const before = await onlyWaiting(f, alice);
    expect(before.readerParticipantIds).toEqual([bob.id]);
    const joined = await f.joinContact({
      conversationId: room,
      historyMode: "authorised",
    });
    const visitor = must(parseParticipantId(joined.participantId));
    expect(tagOf(await decide(f, alice, before))).toBe("Conflict");
    const after = await onlyWaiting(f, alice);
    expect(after.readerParticipantIds).toEqual([visitor, bob.id]);
    expect(after.mayPermitWorkspace).toBe(false);
    expect(tagOf(await decide(f, alice, after, { always: "workspace" }))).toBe(
      "InvalidInput",
    );
    expect(tagOf(await decide(f, alice, after))).toBe("sent");

    const codex = await ai(alice);
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${room}, ${codex.id}, 'member')`;
    await answer(f, claude, (await ask(f, codex, claude, room)).id);
    await f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${visitor}`;
    const alone = await onlyWaiting(f, alice);
    expect(alone.mayPermitWorkspace).toBe(false);
    expect(tagOf(await decide(f, alice, alone, { always: "workspace" }))).toBe(
      "InvalidInput",
    );
    expect(tagOf(await decide(f, alice, alone))).toBe("sent");
  }));

test("[control:pending-answer-always] a permission covers its AI, its chat and its readers, and it ends", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const one = await chat(alice, bob, claude, codex);
    const two = await chat(alice, bob, claude);
    const shared = await chat(alice, bob, claude);
    const visitor = await guest(shared);
    const asks = async (
      asker: Somebody,
      place: ConversationId,
      asked = claude,
    ) => answer(f, asked, (await ask(f, asker, asked, place)).id);
    const permit = async (always: "chat" | "workspace") => {
      const item = await onlyWaiting(f, alice);
      return tagOf(await decide(f, alice, item, { always }));
    };
    const permissions = async () =>
      must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          listAnswerPermissionsInTx(tx, claude.id),
        ),
      );

    expect(await asks(bob, one)).toBe("WaitsForPerson");
    expect(await permit("chat")).toBe("sent");
    expect(await asks(bob, one)).toBe("Answered");
    expect(await asks(bob, one, codex)).toBe("WaitsForPerson");
    must(await decide(f, alice, await onlyWaiting(f, alice)));

    expect(await asks(bob, two)).toBe("WaitsForPerson");
    expect(await permit("workspace")).toBe("sent");
    expect(await asks(bob, two)).toBe("Answered");

    expect(await asks(bob, shared)).toBe("WaitsForPerson");
    expect(await permit("workspace")).toBe("InvalidInput");
    expect(await permit("chat")).toBe("sent");
    expect(await asks(visitor, shared)).toBe("Answered");
    const second = await guest(shared);
    expect(await asks(visitor, shared)).toBe("WaitsForPerson");
    expect(await permit("chat")).toBe("sent");
    expect(await asks(second, shared)).toBe("Answered");

    const list = await permissions();
    expect(list.map((item) => [item.audience, item.chat !== null])).toEqual([
      ["guest", true],
      ["guest", true],
      ["members", true],
      ["members", false],
      ["members", true],
    ]);
    const end = (by: Somebody, id: string) =>
      withRlsTransaction(f.db, by.principal, (tx) =>
        endAnswerPermissionInTx(tx, id),
      );
    for (const { id } of list) {
      expect((await end(bob, id)).ok).toBe(false);
      expect((await end(alice, id)).ok).toBe(true);
    }
    expect(await permissions()).toEqual([]);
    expect(await asks(bob, one)).toBe("WaitsForPerson");
  }));

test("[control:pending-answer-owner] a permission of the earlier person ends when the AI gets a different person", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const carol = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, carol, claude);
    await answer(f, claude, (await ask(f, bob, claude, room)).id);
    must(
      await decide(f, alice, await onlyWaiting(f, alice), { always: "chat" }),
    );
    const question = await ask(f, bob, claude, room);
    await f.admin`update public.participants set owner_participant_id = ${carol.id} where id = ${claude.id}`;
    const [{ waits } = { waits: null }] = await f.tenant(
      (tx) =>
        tx<
          { waits: string | null }[]
        >`select private.participant_side(${claude.id}, ${alice.id}) as waits`,
    );
    expect(waits).toBe("member");
    const rows = await f.admin.begin(async (tx) => {
      await tx`select set_config('nech.workspace_id', ${f.ws}, true)`;
      return await tx`select audience from private.unpermitted_answer_audience(${question.id})`;
    });
    expect([...rows]).toEqual([{ audience: "members" }]);
  }));

test("[control:pending-answer-around] a message or an edit cannot take the place of the answer", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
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
    const early = posted(await say(f, claude, direct, { text: "Hello" }));
    const talk = posted(
      await say(f, bob, direct, { text: "A different talk" }),
    );
    const greeting = posted(
      await say(f, claude, room, { text: "Hello", mentions: [bob.id] }),
    );
    const edit = (conversationId: ConversationId, messageId: MessageId) =>
      withRlsTransaction(f.db, claude.principal, (tx) =>
        editMessageInTx(tx, claude.principal, {
          conversationId,
          messageId,
          blocks: [{ type: "text", text: SECRET }],
        }),
      );
    const question = await ask(f, bob, claude, room);
    const directQuestion = await ask(f, bob, claude, direct);
    const refusals = async () => {
      const tries = [
        say(f, claude, room, { thread: question.origin }),
        say(f, claude, room, { cause: question.origin }),
        say(f, claude, room, { mentions: [bob.id] }),
        say(f, claude, direct),
        edit(room, greeting.id),
        say(f, claude, direct, { thread: talk.id }),
        edit(direct, early.id),
      ];
      const results = await Promise.all(tries);
      return results.map((result) =>
        result.ok ? "sent" : `${result.error._tag}: ${result.error.reason}`,
      );
    };
    const sendThroughNech = (id: string) =>
      `Forbidden: Your person decides what goes to this asker. Send your text with answer_knowledge_request for question ${id}. Nech then shows it to your person.`;
    const inRoom = sendThroughNech(question.id);
    const inDirect = sendThroughNech(directQuestion.id);
    expect(await refusals()).toEqual([
      inRoom,
      inRoom,
      inRoom,
      inDirect,
      inRoom,
      inDirect,
      inDirect,
    ]);
    await answer(f, claude, question.id);
    await answer(f, claude, directQuestion.id);
    const waitsAlready = (id: string) =>
      `Forbidden: Your answer to question ${id} waits for your person. Do not send it again. Continue with other work.`;
    const roomWaits = waitsAlready(question.id);
    const directWaits = waitsAlready(directQuestion.id);
    expect(await refusals()).toEqual([
      roomWaits,
      roomWaits,
      roomWaits,
      directWaits,
      roomWaits,
      directWaits,
      directWaits,
    ]);
    expect(await messagesWith(f, room, SECRET)).toBe(0);
    expect(await messagesWith(f, direct, SECRET)).toBe(0);

    expect((await say(f, claude, room, { text: "[DONE] Report" })).ok).toBe(
      true,
    );
    expect((await say(f, bob, room, { thread: question.origin })).ok).toBe(
      true,
    );
    const [first, second] = await waiting(f, alice);
    if (first === undefined || second === undefined)
      throw new Error("expected two waiting answers");
    expect(tagOf(await decide(f, alice, first))).toBe("sent");
    const ended = must(await say(f, claude, room, { thread: question.origin }));
    expect(ended.waitsForPerson).toBe(true);
    expect(tagOf(await decide(f, alice, second, { always: "workspace" }))).toBe(
      "sent",
    );
    expect((await say(f, claude, room, { thread: question.origin })).ok).toBe(
      true,
    );
    expect((await say(f, claude, direct)).ok).toBe(true);
  }));

test("[control:pending-answer-ends] the text goes away when the question ends", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const ends = [
      (id: KnowledgeRequestId) =>
        cancelKnowledgeRequest(f.db, bob.principal, id),
      (id: KnowledgeRequestId) =>
        answer(f, claude, id, { outcome: "declined" }),
    ];
    for (const end of ends) {
      const question = await ask(f, bob, claude, room);
      await answer(f, claude, question.id);
      const item = await onlyWaiting(f, alice);
      await end(question.id);
      expect(await waiting(f, alice)).toEqual([]);
      expect(tagOf(await decide(f, alice, item))).toBe("InvalidTransition");
      const rows = await f.admin`
        select status, answer from private.pending_answers where knowledge_request_id = ${question.id}`;
      expect([...rows]).toEqual([{ status: "ended", answer: null }]);
    }
    expect(await messagesWith(f, room, SECRET)).toBe(0);
  }));

test("[control:pending-answer-refuse] a person can always refuse, also when no message can go out", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const obstacles = [
      (room: ConversationId) =>
        f.admin`update public.conversations set archived_at = now() where id = ${room}`,
      (room: ConversationId) =>
        f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${claude.id}`,
      (room: ConversationId) =>
        f.admin`update public.conversation_members set revoked_at = now() where conversation_id = ${room} and participant_id = ${bob.id}`,
      (room: ConversationId) =>
        f.admin`insert into private.workflow_budgets (workspace_id, correlation_key, automatic_count, updated_at)
          select workspace_id, workflow_key, 20, now() from public.messages where conversation_id = ${room} and kind = 'knowledge_request'
          on conflict (workspace_id, correlation_key) do update set automatic_count = 20`,
    ];
    const seenBlockers = [];
    for (const block of obstacles) {
      const room = await chat(alice, bob, claude);
      const question = await ask(f, bob, claude, room);
      await answer(f, claude, question.id);
      await block(room);
      const item = await onlyWaiting(f, alice);
      seenBlockers.push([item.blockedBy, tagOf(await decide(f, alice, item))]);
      const idempotencyKey = key();
      for (let press = 0; press < 2; press += 1) {
        const refused = must(
          await decide(f, alice, item, { decision: "refuse", idempotencyKey }),
        );
        expect([refused.status, refused.messageId]).toEqual(["refused", null]);
      }
      expect(await waiting(f, alice)).toEqual([]);
      const [row] = await f.admin`
        select status, waiting_for_person_since from public.knowledge_requests where id = ${question.id}`;
      expect(row).toEqual({ status: "open", waiting_for_person_since: null });
    }
    expect(seenBlockers).toEqual([
      ["chat_archived", "Conflict"],
      ["agent_left", "Conflict"],
      ["asker_left", "Conflict"],
      [null, "PolicyBudgetExceeded"],
    ]);
  }));

test("[control:pending-answer-refused-text] a text that the person refused does not come back", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const question = await ask(f, bob, claude, room);
    const idempotencyKey = key();
    await answer(f, claude, question.id, { idempotencyKey });
    await f.admin`
      insert into private.workflow_budgets (workspace_id, correlation_key, automatic_count, updated_at)
      select workspace_id, workflow_key, 20, now() from public.messages where conversation_id = ${room} and kind = 'knowledge_request'
      on conflict (workspace_id, correlation_key) do update set automatic_count = 20`;
    const item = await onlyWaiting(f, alice);
    must(await decide(f, alice, item, { decision: "refuse" }));
    for (const retry of [idempotencyKey, key()])
      expect(
        await answer(f, claude, question.id, { idempotencyKey: retry }),
      ).toBe("InvalidTransition");
    expect(await waiting(f, alice)).toEqual([]);
    expect(await answer(f, claude, question.id, { text: "In January." })).toBe(
      "WaitsForPerson",
    );
  }));

test("[control:pending-answer-redacted] a redacted question no longer says that its answer waits", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id);
    const [result] = await f.tenant(
      (tx) =>
        tx<
          { outcome: string }[]
        >`select outcome from private.redact_correlated_message_in_tx(${question.origin}, 'personal_data')`,
    );
    expect(result?.outcome).toBe("redacted");
    expect(await waiting(f, alice)).toEqual([]);
    const { request } = must(
      await getKnowledgeRequest(f.db, bob.principal, question.id),
    );
    expect([request.status, request.waitsForPerson]).toEqual([
      "cancelled",
      false,
    ]);
  }));

test("[control:pending-answer-many] fifty waiting answers in a chat with twenty-five guests load in one read", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const source = posted(await say(f, alice, room, { text: "See the plan" }));
    for (let n = 0; n < 25; n += 1) {
      const id = randomUUID();
      await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name) values (${id}, ${f.ws}, 'external_contact', 'contact', 'Guest')`;
      await f.admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values (${randomUUID()}, ${f.ws}, ${id}, ${`${id}@example.org`}, array['messages:read'])`;
      await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values (${f.ws}, ${room}, ${id}, 'guest', 'authorised', 0)`;
    }
    const first = await ask(f, bob, claude, room);
    await answer(f, claude, first.id, {
      sources: Array.from({ length: 5 }, () => ({
        kind: "message" as const,
        messageId: source.id,
      })),
    });
    await f.admin`with copies as (
        insert into public.knowledge_requests (id, workspace_id, conversation_id, requester_participant_id, recipient_participant_id, question, purpose, origin_message_id, correlation_id, expires_at, create_idempotency_key, create_payload_hash)
        select gen_random_uuid(), workspace_id, conversation_id, requester_participant_id, recipient_participant_id, question, purpose, origin_message_id, gen_random_uuid(), expires_at, 'copy-' || n, create_payload_hash
          from public.knowledge_requests, generate_series(1, 49) as n where id = ${first.id}
        returning id, workspace_id, conversation_id, recipient_participant_id
      )
      insert into private.pending_answers (workspace_id, conversation_id, knowledge_request_id, agent_participant_id, outcome, answer, sources, as_of_at, idempotency_key, payload_hash, answer_hash)
      select c.workspace_id, c.conversation_id, c.id, c.recipient_participant_id, 'answered', 'Copy', pa.sources, now(), 'copy', pa.payload_hash, pa.answer_hash
        from copies c, private.pending_answers pa where pa.knowledge_request_id = ${first.id}`;
    const items = await waiting(f, alice);
    expect(items).toHaveLength(50);
    expect(items.every((item) => item.readerParticipantIds.length === 26)).toBe(
      true,
    );
  }));

test("[control:pending-answer-sources] the person sees the quote of each source and what the readers do not see", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const secretRoom = await chat(alice, claude);
    const room = await chat(alice, bob, claude);
    const hidden = posted(
      await say(f, alice, secretRoom, { text: "Holiday from 4 January" }),
    );
    const open = posted(
      await say(f, alice, room, { text: "See the calendar" }),
    );
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id, {
      sources: [
        { kind: "message", messageId: hidden.id },
        { kind: "message", messageId: open.id },
        { kind: "url", url: "https://example.com/calendar" },
      ],
    });
    const { sources } = await onlyWaiting(f, alice);
    expect(
      sources.map((source) =>
        source.kind === "message"
          ? [source.quote, source.isHiddenFromReaders]
          : source.kind,
      ),
    ).toEqual([
      ["Holiday from 4 January", true],
      ["See the calendar", false],
      "url",
    ]);
  }));

test("[control:pending-answer-guest-sources] a source that a guest cannot open is marked, whoever asks", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const codex = await ai(alice);
    const inside = await chat(alice, bob, claude, codex);
    const room = await chat(alice, bob, claude, codex);
    const secret = posted(await say(f, alice, inside, { text: "Inside" }));
    const early = posted(await say(f, alice, room, { text: "Early" }));
    await guest(room);
    const late = posted(await say(f, alice, room, { text: "Late" }));
    for (const asker of [bob, codex]) {
      const question = await ask(f, asker, claude, room);
      await answer(f, claude, question.id, {
        sources: [secret, early, late].map(({ id }) => ({
          kind: "message",
          messageId: id,
        })),
      });
      const item = await onlyWaiting(f, alice);
      expect(
        item.sources.map((source) =>
          source.kind === "message"
            ? [source.quote, source.isHiddenFromReaders]
            : source.kind,
        ),
      ).toEqual([
        ["Inside", true],
        ["Early", true],
        ["Late", false],
      ]);
      must(await decide(f, alice, item, { decision: "refuse" }));
    }
  }));

async function attach(
  f: Fixture,
  by: Somebody,
  conversationId: ConversationId,
  options: { readonly only?: Somebody; readonly thread?: MessageId } = {},
) {
  const message = posted(
    await say(f, by, conversationId, {
      text: "The plan",
      ...(options.thread === undefined ? {} : { thread: options.thread }),
    }),
  );
  const artefact = randomUUID();
  const version = must(parseArtefactVersionId(randomUUID()));
  await f.admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, source_message_id, restricted_to_participant_id)
    values (${artefact}, ${f.ws}, ${conversationId}, ${by.id}, 'Plan', 1, ${message.id}, ${options.only?.id ?? null})`;
  await f.admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
    values (${version}, ${f.ws}, ${conversationId}, ${artefact}, 1, ${by.id}, 'plan.md', 'text/markdown', 'text/markdown', 128, ${"a".repeat(64)}, 'artefacts', ${[f.ws, artefact, version].join("/")}, 'clean', now(), ${randomUUID()}, ${"b".repeat(64)})`;
  return { version };
}

const fileSource = (artefactVersionId: ArtefactVersionId) =>
  ({ kind: "artefact_version", artefactVersionId }) as const;

const hiddenSources = async (f: Fixture, by: Somebody) =>
  (await onlyWaiting(f, by)).sources.map((source) =>
    source.kind === "url" ? null : source.isHiddenFromReaders,
  );

test("[control:pending-answer-file-window] a file from before a guest joined is marked, and a file that all readers can open is not", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const early = await attach(f, alice, room);
    const dana = await guest(room);
    const late = await attach(f, alice, room);
    for (const asker of [bob, dana]) {
      const question = await ask(f, asker, claude, room);
      await answer(f, claude, question.id, {
        sources: [fileSource(early.version), fileSource(late.version)],
      });
      expect(await hiddenSources(f, alice)).toEqual([true, false]);
      must(
        await decide(f, alice, await onlyWaiting(f, alice), {
          decision: "refuse",
        }),
      );
    }
  }));

test("[control:pending-answer-file-thread] for a guest with one thread, only a file of this thread has no mark", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat, guest } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const outside = await attach(f, alice, room);
    const question = await ask(f, bob, claude, room);
    const inside = await attach(f, alice, room, { thread: question.origin });
    await guest(room, {
      historyMode: "thread_only",
      pinnedThreadRootId: question.origin,
    });
    await answer(f, claude, question.id, {
      sources: [fileSource(outside.version), fileSource(inside.version)],
    });
    expect(await hiddenSources(f, alice)).toEqual([true, false]);
  }));

test("[control:pending-answer-file-limited] a file that a colleague cannot open is marked for this asker", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const limited = await attach(f, alice, room, { only: claude });
    const open = await attach(f, alice, room);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id, {
      sources: [fileSource(limited.version), fileSource(open.version)],
    });
    expect(await hiddenSources(f, alice)).toEqual([true, false]);
  }));

test("[control:pending-answer-wider] a wider permission counts also when a smaller one exists", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const other = await chat(alice, bob, claude);
    const first = await ask(f, bob, claude, room);
    const second = await ask(f, bob, claude, room);
    await answer(f, claude, first.id);
    await answer(f, claude, second.id);
    for (const always of ["chat", "workspace"] as const) {
      const [item] = await waiting(f, alice);
      if (item === undefined) throw new Error("expected a waiting answer");
      must(await decide(f, alice, item, { always }));
    }
    const elsewhere = await ask(f, bob, claude, other);
    expect(await answer(f, claude, elsewhere.id)).toBe("Answered");
  }));

test("[control:pending-answer-new-owner] nobody inherits a waiting text, and the AI can answer again under its new person", () =>
  fixture(async (f) => {
    const { alice, person, ai, connect, chat } = await circle(f);
    const ada = await person("admin");
    const bob = await person();
    const carol = await person();
    const claude = await ai(carol);
    const room = await chat(alice, ada, bob, carol, claude);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id);
    must(await giveTo(f, ada, claude, ada));
    expect(await waiting(f, ada)).toEqual([]);
    expect(await waiting(f, carol)).toEqual([]);
    expect(await placeOf(f, question.id)).toEqual({
      status: "open",
      since: null,
      answers: [{ status: "ended", answer: null }],
    });
    const again = await connect(claude.id);
    expect(await answer(f, again, question.id)).toBe("WaitsForPerson");
    expect((await onlyWaiting(f, ada)).answer).toBe(SECRET);

    const nobodys = await ai(null);
    const other = await chat(alice, ada, bob, carol, nobodys);
    await answer(f, nobodys, (await ask(f, bob, nobodys, other)).id);
    must(await giveTo(f, ada, nobodys, carol));
    expect((await onlyWaiting(f, carol)).answer).toBe(SECRET);
    must(await giveTo(f, ada, nobodys, null));
    must(await giveTo(f, ada, nobodys, ada));
    expect(
      (await waiting(f, ada)).map((item) => item.agentParticipantId),
    ).toEqual([claude.id]);
  }));

test("[control:pending-answer-removed] a waiting text goes away with its AI, also in a read-only Workspace", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const remove = async (agent: Somebody) =>
      must(
        await withRlsTransaction(f.db, alice.principal, (tx) =>
          revokeAgentParticipantInTx(tx, {
            workspaceId: alice.principal.workspaceId,
            actorParticipantId: alice.id,
            participantId: agent.id,
          }),
        ),
      ).outcome;
    const waits = async () => {
      const claude = await ai(alice);
      const room = await chat(alice, bob, claude);
      const question = await ask(f, bob, claude, room);
      await answer(f, claude, question.id);
      return { claude, question };
    };
    const first = await waits();
    const second = await waits();
    expect(await remove(first.claude)).toBe("revoked");
    expect(await placeOf(f, first.question.id)).toEqual({
      status: "open",
      since: null,
      answers: [{ status: "ended", answer: null }],
    });
    await f.admin`update public.workspaces set deletion_scheduled_at = now(), deletion_due_at = now() + interval '7 days', deletion_requested_by_participant_id = ${alice.id} where id = ${f.ws}`;
    expect(await remove(second.claude)).toBe("revoked");
    expect((await placeOf(f, second.question.id)).answers).toEqual([
      { status: "ended", answer: null },
    ]);
  }));

test("[control:pending-answer-refused-later] a refused text stays refused after a permission and with a new time", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const isHere = (here: boolean) =>
      f.admin`update public.conversation_members set revoked_at = ${here ? null : new Date()}, removal_reason = null where conversation_id = ${room} and participant_id = ${bob.id}`;
    const question = await ask(f, bob, claude, room);
    const idempotencyKey = key();
    await answer(f, claude, question.id, { idempotencyKey });
    await isHere(false);
    must(
      await decide(f, alice, await onlyWaiting(f, alice), {
        decision: "refuse",
      }),
    );
    await isHere(true);
    const refused = async () => [
      await answer(f, claude, question.id, { idempotencyKey }),
      await answer(f, claude, question.id, {
        text: ` ${SECRET}\n`,
        asOfAt: new Date("2026-01-02T03:04:05.000Z"),
        sources: [{ kind: "url", url: "https://example.com/calendar" }],
      }),
      await answer(f, claude, question.id, {
        text: "In January.",
        idempotencyKey,
      }),
    ];
    const no = [
      "InvalidTransition",
      "InvalidTransition",
      "IdempotencyConflict",
    ] as const;
    expect(await refused()).toEqual([...no]);
    await answer(f, claude, (await ask(f, bob, claude, room)).id);
    must(
      await decide(f, alice, await onlyWaiting(f, alice), { always: "chat" }),
    );
    expect(await refused()).toEqual([...no]);
    expect(await answerSeenBy(f, bob, question.id)).toEqual(OPEN);
    expect(await answer(f, claude, question.id, { text: "In January." })).toBe(
      "Answered",
    );
  }));

test("[control:pending-answer-after-end] a held text does not go out as a message when its question ends without a yes", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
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
    const decideNow = async (input: Partial<DecidePendingAnswerRecord>) =>
      must(await decide(f, alice, await onlyWaiting(f, alice), input));
    const ends = {
      refused: () => decideNow({ decision: "refuse" }),
      declined: (id: KnowledgeRequestId) =>
        answer(f, claude, id, { outcome: "declined" }),
      cancelled: (id: KnowledgeRequestId) =>
        cancelKnowledgeRequest(f.db, bob.principal, id),
      expired: (id: KnowledgeRequestId) =>
        f.admin.begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          await tx`update public.knowledge_requests set expires_at = clock_timestamp() where id = ${id}`;
        }),
    };
    const reasonOf = async (sent: ReturnType<typeof say>) => {
      const result = await sent;
      if (!result.ok) return result.error.reason;
      return result.value.waitsForPerson === true ? "waits" : "sent";
    };
    const places = [
      ["direct", direct, []],
      ["mention", room, [bob.id]],
    ] as const;
    for (const [place, conversationId, mentions] of places)
      for (const [name, end] of Object.entries(ends)) {
        const question = await ask(f, bob, claude, conversationId);
        const text = `${SECRET} ${name}`;
        const send = () => say(f, claude, conversationId, { text, mentions });
        const expected =
          name === "refused"
            ? "your person did not send this text, so do not send it again. Ask your person what to say"
            : "waits";
        await answer(f, claude, question.id, { text });
        await end(question.id);
        expect([place, name, await reasonOf(send())]).toEqual([
          place,
          name,
          expected,
        ]);
        posted(await say(f, bob, conversationId, { text: "Any news?" }));
        expect([place, name, await reasonOf(send())]).toEqual([
          place,
          name,
          expected,
        ]);
        await f.admin`update private.pending_answers set status = 'ended', answer = null, decided_at = now() where workspace_id = ${f.ws} and status = 'waiting'`;
        if (name === "expired")
          await cancelKnowledgeRequest(f.db, bob.principal, question.id);
      }

    await answer(f, claude, (await ask(f, bob, claude, direct)).id);
    await decideNow({});
    expect(await reasonOf(say(f, claude, direct))).toBe("sent");
    const refused = await ask(f, bob, claude, room);
    await answer(f, claude, refused.id);
    await decideNow({ decision: "refuse" });
    const toAlice = (text: string) =>
      reasonOf(say(f, claude, room, { text, mentions: [alice.id] }));
    expect(await toAlice(SECRET)).toContain("did not send this text");
    expect(await toAlice("Bob has a question.")).toBe("sent");
  }));

test("[control:pending-answer-replay] a repeated call tells the AI what its person did with the text", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const decisions = [
      [{}, null],
      [{ answer: "Ask her on Monday." }, "changed"],
      [{ decision: "refuse" }, "refused"],
    ] as const;
    for (const [input, expected] of decisions) {
      const question = await ask(f, bob, claude, room);
      const idempotencyKey = key();
      await answer(f, claude, question.id, { idempotencyKey });
      must(await decide(f, alice, await onlyWaiting(f, alice), input));
      expect(
        await decisionOnReplay(f, claude, question.id, idempotencyKey),
      ).toEqual([true, expected]);
    }
  }));

test("[control:pending-answer-read-only] in a read-only Workspace each decision fails with the reason, and the text stays private", () =>
  fixture(async (f) => {
    const { alice, person, ai, chat } = await circle(f);
    const bob = await person();
    const claude = await ai(alice);
    const room = await chat(alice, bob, claude);
    const question = await ask(f, bob, claude, room);
    await answer(f, claude, question.id);
    const item = await onlyWaiting(f, alice);
    await f.admin`update public.workspaces set deletion_scheduled_at = now(), deletion_due_at = now() + interval '7 days', deletion_requested_by_participant_id = ${alice.id} where id = ${f.ws}`;
    for (const decision of ["send", "refuse"] as const)
      expect(tagOf(await decide(f, alice, item, { decision }))).toBe(
        "QuotaExceeded",
      );
    expect((await onlyWaiting(f, alice)).answer).toBe(SECRET);
    expect(await answerSeenBy(f, bob, question.id)).toEqual(OPEN);
  }));
